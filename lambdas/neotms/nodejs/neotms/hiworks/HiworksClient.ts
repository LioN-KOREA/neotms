// SPDX-License-Identifier: MIT
//
// Sends Hiworks office mail as the signed-in user. Its only consumer is the handover mail (
// `NeotmsHandoverManager`), and it is the one external integration in this repository with no
// published API to work from - it mirrors, request for request, what the browser actually sends at
// mails.office.hiworks.com. Every header matters as a result: drop `Origin` or `Referer` and the
// call is refused.
//
// ## Why this lives here and not under lambdas/common
//
// It arrived in `lambdas/common/layers/nodejs/hiworks/`. That tree is base code lifted from the LPX
// project, and `tsconfig.app.json` DELIBERATELY excludes it from the typecheck - it imports Cognito
// and KMS packages NEOTMS does not install, and it must not be able to block a NEOTMS deploy (see
// that file's header). Leaving this module there while NEOTMS code imports it breaks two things at
// once: the import drags the file into the typecheck anyway while it sits in a directory marked as
// unchecked, and the next refresh of that base code from LPX would quietly delete a NEOTMS-only
// file along with the feature that depends on it.
//
// ## The credentials belong to the caller and are kept nowhere
//
// The sign-in id and password are collected in the dialog, passed down to this module, exchanged
// for a `PHPSESSID`, and dropped. They are not stored, not logged, and the mail goes out from the
// CALLER'S OWN Hiworks account. There being no shared company sender is the point - with one, this
// endpoint would have become the authority to mail anybody under the company's name.

import { pipeline, Readable } from "node:stream";
import { multipartStream } from "../../../../common/layers/nodejs/utils/MultipartStream.js";
import https from 'node:https';
import http from 'node:http';

const REQUEST_HEADERS_BASE = {
    "Accept-Encoding": "gzip, deflate, br, zstd",
    "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
    "Connection": "keep-alive",
    "sec-ch-ua": "\"Chromium\";v=\"142\", \"Microsoft Edge\";v=\"142\", \"Not_A Brand\";v=\"99\"",
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": "Windows",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
    "x-skip-session-refresh": "true"
}
export interface HiworksAuthData { sessionId: string; officeId: string; }
export interface HiworksAPIResult<T> { result: T, status: number }
export interface HiworksMailCertKey { mailCertKey: string }

const HIWORKS_LOGIN_ENDPOINT = "https://auth-api.office.hiworks.com/office-web/login";
export async function hiworksLogin(id: string, pw: string): Promise<HiworksAPIResult<HiworksAuthData | null>> {
    const requestData = {
        id: id,
        ip_security_level: "1",
        password: pw
    };
    const response = await fetch(HIWORKS_LOGIN_ENDPOINT, {
        method: "POST",
        headers: {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Host": "auth-api.office.hiworks.com",
            "Origin": "https://login.office.hiworks.com",
            "Referer": "https://login.office.hiworks.com/",
        },
        body: JSON.stringify(requestData)
    }).catch(_ => null);
    if (!response || response.status != 200) return { status: response?.status ?? -1, result: null }
    const cookies = response.headers.getSetCookie();
    let sessionId: string | null = null;
    let officeId: string | null = null;
    for (const cookie of cookies) {
        if (cookie.startsWith("PHPSESSID=")) {
            const nameValue = cookie.slice(10).split(";")[0];
            sessionId = nameValue.trim();
        } else if (cookie.startsWith("h_officeid=")) {
            const nameValue = cookie.slice(11).split(";")[0];
            officeId = nameValue.trim();
        }
    }
    if (!sessionId || !officeId) return { status: 500, result: null }
    return { result: { officeId, sessionId }, status: 200 };
}


const HIWORKS_ME_API_ENDPOINT = "https://office-account-api.office.hiworks.com/v3/users/me"
export interface HiworksAccountInfo {
    id: string;
    officeNo: string;
    hiworksAccountNo: string;
    accountId: string;
    name: string;
    email: string;
    isOfficeAdmin: boolean;
    isActive: boolean;
    isDeleted: boolean;
    isRegistered: boolean;
}
export async function fetchHiworksAccountData({ sessionId, officeId }: HiworksAuthData): Promise<HiworksAPIResult<HiworksAccountInfo | null>> {
    const res = await fetch(HIWORKS_ME_API_ENDPOINT, {
        headers: {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/vnd.api+json",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Host": "auth-api.office.hiworks.com",
            "Origin": "https://groups.office.hiworks.com",
            "Referer": "https://groups.office.hiworks.com/",
        },
    }).catch(_ => null);
    if (!res || res.status !== 200) {
        return { status: res?.status ?? -1, result: null };
    }
    const resJson = await res.json().catch(_ => null)
    if (!resJson || typeof resJson !== "object" || !("data" in resJson) || typeof resJson.data !== "object" || !resJson.data) {
        return { status : 500, result : null };
    }
    const resData : Record<string, unknown> = resJson.data as Record<string, unknown>
    if (!resData || typeof resData !== "object" ||
        !("id" in resData && typeof resData.id === "string") ||
        !("attributes" in resData && typeof resData.attributes === "object" && resData.attributes !== null) ||
        !("office_no" in resData.attributes && typeof resData.attributes.office_no === "string") ||
        !("hiworks_account_no" in resData.attributes && typeof resData.attributes.hiworks_account_no === "string") ||
        !("account_id" in resData.attributes && typeof resData.attributes.account_id === "string") ||
        !("name" in resData.attributes && typeof resData.attributes.name === "string") ||
        !("email" in resData.attributes && typeof resData.attributes.email === "string") ||
        !("is_office_admin" in resData.attributes && typeof resData.attributes.is_office_admin === "boolean") ||
        !("is_active" in resData.attributes && typeof resData.attributes.is_active === "boolean") ||
        !("is_deleted" in resData.attributes && typeof resData.attributes.is_deleted === "boolean") ||
        !("is_registed" in resData.attributes && typeof resData.attributes.is_registed === "boolean")
    ) return { status: 500, result: null };
    return {
        status: 200,
        result: {
            id: resData.id,
            hiworksAccountNo: resData.attributes.hiworks_account_no,
            officeNo: resData.attributes.office_no,
            accountId: resData.attributes.account_id,
            email: resData.attributes.email,
            name: resData.attributes.name,
            isOfficeAdmin: resData.attributes.is_office_admin,
            isActive: resData.attributes.is_active,
            isDeleted: resData.attributes.is_deleted,
            isRegistered: resData.attributes.is_registed
        }
    }

}

export async function fetchHiworksMailCertKey({ sessionId, officeId }: HiworksAuthData): Promise<HiworksAPIResult<HiworksMailCertKey | null>> {
    const res = await fetch("https://mail-api.office.hiworks.com/v2/mails/cert-key", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "body": null,
        "method": "POST"
    }).catch(_ => null);
    if (!res || res.status !== 200) {
        return { status: res?.status ?? -1, result: null };
    }
    const resData = await res.json().catch(_ => null)
    if (!resData || typeof resData !== "object" ||
        !("data" in resData && typeof resData.data === "string")
    ) return { status: 500, result: null };
    return {
        status: 200,
        result: {
            mailCertKey: resData.data
        }
    }
}

/**
 * One attachment, as BYTES THAT HAVE NOT BEEN READ YET.
 *
 * This replaced `File` for one reason: a `File` must be built from memory, so attaching a 100MB
 * document meant holding it - measured at ~440MB of RSS for a 96MB file, which is most of a
 * 512MB Lambda before the second attachment starts. The size travels alongside the stream because
 * the multipart body carries an exact Content-Length (see utils/MultipartStream.ts for why that is
 * not optional here).
 *
 * `open()` is LAZY, and that is not a detail. The uploads run one after another, so opening every
 * attachment up front would hold N S3 sockets idle - the fifth one for however long the first four
 * take, which for 100MB files is minutes. S3 drops an idle response body, and the symptom would be
 * a mid-stream failure on the later attachments only. Opening each one immediately before its
 * upload keeps exactly one body live.
 *
 * The returned stream is consumable once. Nothing retries a mail send, so nothing needs it twice.
 */
export interface HiworksAttachmentSource {
    fileName: string,
    contentType: string,
    size: number,
    open: () => Promise<Readable>,
}

export interface HiworksAttachmentResult {
    no: number,
    mailSerial: string,
    name: string,
    fileSize: number,
    createdAt: string,
    cid: boolean,
}

export async function fetchLargeDataHTTP(
    url: string,
    options: {
        method?: string;
        headers?: Record<string, string>;
        body: ReadableStream<Uint8Array>;
    }
) {
    const parsedUrl = new URL(url);
    const transport = parsedUrl.protocol === 'http:' ? http : https;

    // Convert your existing Web ReadableStream to a Node Readable (zero buffering)
    const nodeBody = Readable.fromWeb(options.body as any);

    return new Promise<{
        ok: boolean;
        status: number;
        text: () => Promise<string>;
        json: () => Promise<any>;
    }>((resolve, reject) => {
        const req = transport.request(
            parsedUrl,
            {
                method: options.method ?? 'POST',
                headers: options.headers,
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    const status = res.statusCode ?? 500;
                    resolve({
                        ok: status >= 200 && status < 300,
                        status,
                        text: async () => raw,
                        json: async () => JSON.parse(raw),
                    });
                });
            }
        );

        req.on('error', reject);

        // Manually pump chunks with strict TCP 'drain' backpressure
        (async () => {
            try {
                for await (const chunk of nodeBody) {
                    if (!req.write(chunk)) {
                        await new Promise<void>((r) => req.once('drain', r));
                    }
                }
                req.end();
            } catch (err) {
                req.destroy(err as Error);
                reject(err);
            }
        })();
    });
}

export interface HiworksDocumentFileAttachResult { id : number, fileSize : number, fileExtension : string, fileName : string }
export async function attachFileToCompanyDocument({ sessionId, officeId }: HiworksAuthData, 
    senderNodeId: number, yearsPreserved: number, 
    securityLevel: string /* S, A, etc.. */, 
    approvers : { user : HiworksDocumentApproverUser, approvalType : HiworksApprovalType }[], fileToAttach: HiworksAttachmentSource): Promise<HiworksAPIResult<HiworksDocumentFileAttachResult | null>> {
    // Same field names, same framing, same fixed Content-Length as the FormData version this
    // replaces - only the bytes are now pulled from S3 one chunk at a time instead of being held.
    const multipart = multipartStream({ 
        node_id : `${senderNodeId}`,
        preserved_term : `${yearsPreserved}`,
        security_level : securityLevel,
        approval_first_line : approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_APPROVER).map(fi => `${fi.user.userId}|${fi.user.groupNodeId}`).join(","),
        approval_second_line : approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_CONSENT).map(fi => `${fi.user.userId}|${fi.user.groupNodeId}`).join(","),
        approval_third_line : approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_FINANCIAL_CONSENT).map(fi => `${fi.user.userId}|${fi.user.groupNodeId}`).join(","),
        approval_fourth_line : approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_CC).map(fi => `${fi.user.userId}|${fi.user.groupNodeId}`).join(","),

    }, {
        field: "file",
        fileName: fileToAttach.fileName,
        contentType: fileToAttach.contentType,
        size: fileToAttach.size,
        body: await fileToAttach.open(),
    });
    const res = await fetch("https://approval-storage-api.office.hiworks.com/upload/file", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json, text/javascript, */*; q=0.01",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://approval.office.hiworks.com",
            "Referer": "https://approval.office.hiworks.com/",
            "Content-Type": multipart.contentType,
            "Content-Length": String(multipart.contentLength)
        },
        "body": multipart.stream,
        "duplex": "half",
        "method": "POST"
    } as RequestInit).catch(_ => null);
    if (!res || res.status !== 200) {
        return { status: res?.status ?? -1, result: null };
    }
    const resData = await res.json().catch(_ => null)
    if (!resData || typeof resData !== "object" ||
        !("data" in resData && typeof resData.data === "object" && resData.data != null
            && "id" in resData.data && typeof resData.data.id === "number"
            && "original_file_name" in resData.data && typeof resData.data.original_file_name === "string"
            && "file_size" in resData.data && typeof resData.data.file_size === "number"
            && "file_ext" in resData.data && typeof resData.data.file_ext === "string"
        )
    ) return { status: 204, result: null };
    // Successful, but no content. Probably shouldn't flag as failure, since it's quite unlikely that we will need the response data for purposes other than debugging.
    return {
        status: 200,
        result: {
            id : resData.data.id,
            fileSize : resData.data.file_size,
            fileExtension : resData.data.file_ext,
            fileName : resData.data.original_file_name,
        }
    }
}

export interface HiworksDocumentApproverUser {
    groupNodeId: string,
    groupName: string, // 부서명
    userName: string, // 성명
    userId: string,
    userAccountId: string,
    userPosition: string, //직책
}
export async function getCompanyDocumentApprovers({ sessionId, officeId }: HiworksAuthData)
    : Promise<HiworksAPIResult<HiworksDocumentApproverUser[] | null>> {
    try {
        const res = await fetch("https://approval.office.hiworks.com/lion-korea.com/approval/universal_ajax/", {
            "headers": {
                ...REQUEST_HEADERS_BASE,
                "accept": "*/*",
                "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
                "priority": "u=1, i",
                "x-requested-with": "XMLHttpRequest",
                "cookie": `h_officeid=${officeId}; PHPSESSID=${sessionId};`,
                "Referer": "https://approval.office.hiworks.com/lion-korea.com/approval/document/write"
            },
            "body": "pMenu=members&pCallback=ApprovalUniversalTree.resultMembers",
            "method": "POST"
        });
        if (res.status !== 200) {
            return { status: res.status, result: null }
        }
        const results = await res.json();
        if (!results || typeof results !== "object" || !("result" in results) || !Array.isArray(results.result)) {
            return { status: 500, result: null }
        }
        const resArray: HiworksDocumentApproverUser[] = []
        results.result.forEach(fe => {
            const f = fe as Record<string, unknown>
            const groupNodeId: string | null = typeof f['node_id'] === "string" ? f['node_id'] : null;
            const groupName = typeof f['node_name'] === "string" ? f['node_name'] : null;
            const userId = typeof f['user_no'] === "string" ? f['user_no'] : null;
            const userName = typeof f['user_name'] === "string" ? f['user_name'] : null;
            const userAccountId = typeof f['user_id'] === "string" ? f['user_id'] : null;
            const userPosition = typeof f['position'] === "string" ? f['position'] : null;
            if (groupNodeId && groupName && userId && userName && userAccountId && userPosition) {
                resArray.push({ groupNodeId, groupName, userId, userName, userAccountId, userPosition });
            }
        })
        return { status: 200, result: resArray }
    } catch (err) {
        return { status: -1, result: null }
    }

}

export enum HiworksApprovalType {
    APPROVAL_TYPE_APPROVER, // In Korean : 결재자
    APPROVAL_TYPE_CONSENT, // In Korean : 합의
    APPROVAL_TYPE_FINANCIAL_CONSENT, // In Korean : 재무합의
    APPROVAL_TYPE_CC, // In Korean : 참조
}

/*
 * NOTE (2026-12-10): `pTitle` and `pContent` are both URL-ENCODED, and must stay that way.
 *
 * The body is `application/x-www-form-urlencoded` and the 지출결의서 form HTML is full of `&nbsp;`
 * and `&quot;`: unencoded, every `&` ends the parameter, so the document would be truncated at the
 * first entity and the remainder parsed as junk parameters. The same holds for a title - a person
 * typing `A & B` is enough to lose everything after it.
 */
export async function postCompanyDocumentForApproval({ sessionId, officeId }: HiworksAuthData, 
    title : string,
    formId : number, senderNodeId: number, yearsPreserved: number, 
    securityLevel: string /* S, A, etc.. */, 
    approvers : { user : HiworksDocumentApproverUser, approvalType : HiworksApprovalType }[],
    htmlContents : string,
    attachedFiles : HiworksDocumentFileAttachResult[] = []) : Promise<HiworksAPIResult<number | null>> {
    try {
        const approvalLine = approvers.filter(fi => fi.approvalType !== HiworksApprovalType.APPROVAL_TYPE_CC).map((fi, idx) => ({user_no:fi.user.userId,node_id:fi.user.groupNodeId,group:idx+1,seq:idx+1,approval_type:fi.approvalType===HiworksApprovalType.APPROVAL_TYPE_APPROVER?"A":fi.approvalType===HiworksApprovalType.APPROVAL_TYPE_CONSENT?"D":"E"}))
        const res = await fetch("https://approval.office.hiworks.com/lion-korea.com/approval/document_ajax/", {
            "headers": {
                ...REQUEST_HEADERS_BASE,
                "accept": "*/*",
                "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
                "priority": "u=1, i",
                "x-requested-with": "XMLHttpRequest",
                "cookie": `h_officeid=${officeId}; PHPSESSID=${sessionId};`,
                "Referer": "https://approval.office.hiworks.com/lion-korea.com/approval/document/write"
            },
            "body": `pMenu=save_document&pMode=WRITE&pExtraMode=&pDocumentNo=&pOriginalDocumentNo=&pFormNo=${formId}&pNodeId=${senderNodeId}&pPreservedTerm=${yearsPreserved}&pSecurityLevel=${securityLevel}&pFirstLine=${approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_APPROVER).map(fi => `${fi.user.userId}%7C${fi.user.groupNodeId}`).join(",")}&pSecondLine=${approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_CONSENT).map(fi => `${fi.user.userId}%7C${fi.user.groupNodeId}`).join(",")}&pThirdLine=${approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_FINANCIAL_CONSENT).map(fi => `${fi.user.userId}%7C${fi.user.groupNodeId}`).join(",")}&pFourthLine=${approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_CC).map(fi => `${fi.user.userId}%7C${fi.user.groupNodeId}`).join(",")}&pTitle=${encodeURIComponent(title)}&pContent=${encodeURIComponent(htmlContents)}&${attachedFiles.length > 0 ? `${attachedFiles.map(fi => `pAttahcedFile%5B%5D=${fi.id}`).join("&")}&` : ""}pCallback=ApprovalDocument.resultSaveDocument&pDocumentType=remittance&pApprovalMethod=ADEF&pDepartmentBox=%7B%22node_id%22%3A%22%22%2C%22node_name%22%3A%22%22%2C%22box_type%22%3A%22DEFAULT%22%7D&pSharedContent=&pUniversal=Y&pUniversalApprovalUsers=${encodeURIComponent(JSON.stringify([...approvalLine, ...approvers.filter(fi => fi.approvalType === HiworksApprovalType.APPROVAL_TYPE_CC).map((fi, idx) => ({user_no:fi.user.userId,node_id:fi.user.groupNodeId,group:approvalLine.length+idx+1,seq:idx+1,approval_type:"F"}))]))}`,
            "method": "POST"
        });
        if (!res || res.status !== 200) {
            return { status : res?.status ?? -1, result : null }
        }
        const r = await res.json();
        if (!r || typeof r !== "object" || !("document_no" in r) || typeof r.document_no !== "number") {
            return { status : 204, result : null }
        }
        return { status : 200, result : r.document_no }
    } catch (err) {
        return { status: -1, result: null }
    }
}

export async function attachFileToEmail({ sessionId, officeId }: HiworksAuthData, mailKey: string, fileToAttach: HiworksAttachmentSource): Promise<HiworksAPIResult<HiworksAttachmentResult | null>> {
    // Same field names, same framing, same fixed Content-Length as the FormData version this
    // replaces - only the bytes are now pulled from S3 one chunk at a time instead of being held.
    const multipart = multipartStream({ mail_serial: mailKey }, {
        field: "file",
        fileName: fileToAttach.fileName,
        contentType: fileToAttach.contentType,
        size: fileToAttach.size,
        body: await fileToAttach.open(),
    });
    const res = await fetch("https://mail-api.office.hiworks.com/v2/mails/temp-attachments", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/",
            "Content-Type": multipart.contentType,
            "Content-Length": String(multipart.contentLength)
        },
        "body": multipart.stream,
        "duplex": "half",
        "method": "POST"
    } as RequestInit).catch(_ => null);
    if (!res || res.status !== 200) {
        return { status: res?.status ?? -1, result: null };
    }
    const resData = await res.json().catch(_ => null)
    if (!resData || typeof resData !== "object" ||
        !("data" in resData && typeof resData.data === "object" && resData.data != null
            && "no" in resData.data && typeof resData.data.no === "number"
            && "mail_serial" in resData.data && typeof resData.data.mail_serial === "string"
            && "name" in resData.data && typeof resData.data.name === "string"
            && "file_size" in resData.data && typeof resData.data.file_size === "number"
            && "created_at" in resData.data && typeof resData.data.created_at === "string"
            && "cid" in resData.data && typeof resData.data.cid === "boolean"
        )
    ) return { status: 204, result: null };
    // Successful, but no content. Probably shouldn't flag as failure, since it's quite unlikely that we will need the response data for purposes other than debugging.
    return {
        status: 200,
        result: {
            no: resData.data.no,
            mailSerial: resData.data.mail_serial,
            name: resData.data.name,
            fileSize: resData.data.file_size,
            createdAt: resData.data.created_at,
            cid: resData.data.cid
        }
    }
}

export const WRAP_ORIGINAL_EMAIL = (emailHtml: string) => `<div class="se-contents" role="textbox" style="box-sizing: content-box; font-family: &quot;맑은 고딕&quot;; font-size: 16px; line-height: 1.6;" data-document-fixed-width="false"><p style="margin: 0px;"><br></p><div id="reply_forward_body" class="se-div"><blockquote style="padding-left: 5px; padding-right: 0px; margin-left: 5px; margin-right: 0px; border-left: 2px solid rgb(0, 0, 0);">${emailHtml}</blockquote></div></div>`
export const HIWORKS_ATTACHMENT_TEMPLATE: (files: HiworksLargeFileUploadResult[]) => string = (files) => `<div class="se-contents" role="textbox" style="box-sizing: content-box; font-family: &quot;맑은 고딕&quot;; font-size: 16px; line-height: 1.6;" data-document-fixed-width="false"><div class="se-div"><p style="margin: 0px;"><span>대용량 첨부파일 ${files.length}개 - 다운로드 기한 :&nbsp;</span><span>${`${files[0]?.deleteDate ?? "발송일로부터 14일"}`}</span><span>&nbsp;/ 최대&nbsp;</span><span>500</span><span>회 가능</span></p>${files.map(file => `<div class="se-div"><p style="margin: 0px;"><span class="se-drawing-object-wrapper se-image" style="text-indent: 0px; vertical-align: text-bottom; display: inline-block;"><img style="vertical-align: bottom; width: 16px; height: 16px;" src="https://static.hiworks.com/office/static/images/file_icon/pdf.png" width="16" height="16"></span><span>&nbsp;</span><a style="text-decoration: none; font-size: 14px; color: rgb(22, 63, 199);" data-href="${file.downloadUrl}" target="_blank" href="${file.downloadUrl}"><span>${file.fileName} (${file.fileSize}바이트)&nbsp;</span></a></p></div>`)}</div><hr><div class="se-div \&quot;se-contents\&quot;" data-document-fixed-width="\&quot;false\&quot;" role="\&quot;textbox\&quot;"><p style="margin: 0px;"><br></p></div></div>`
export interface HiworksLargeFileUploadResult {
    deleteDate: string,
    downloadUrl: string,
    fileName: string,
    fileSize: string,
    uid: string,
}
export async function uploadLargeEmailAttachment({ sessionId, officeId }: HiworksAuthData, mailKey: string, fileToAttach: HiworksAttachmentSource): Promise<HiworksAPIResult<HiworksLargeFileUploadResult | null>> {
    // The large-file path is the one that made streaming necessary: these are the attachments over
    // 10MB, and the whole point of routing them to the filebox is that they are big.
    const multipart = multipartStream({ serial_key: mailKey }, {
        field: "Filedata",
        fileName: fileToAttach.fileName,
        contentType: fileToAttach.contentType,
        size: fileToAttach.size,
        body: await fileToAttach.open(),
    });
    const res = await fetchLargeDataHTTP("https://filebox-api.hiworks.com/api/upload", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/",
            "Content-Type": multipart.contentType,
            "Content-Length": String(multipart.contentLength)
        },
        "body": multipart.stream,
        //"duplex": "half",
        "method": "POST"
    }).catch(err => console.error(err));
    if (!res || (res.status !== 200 && res.status !== 201)) {
        return { status: res?.status ?? -1, result: null };
    }
    const resData = await res.json().catch(_ => null)
    if (!resData || typeof resData !== "object" ||
        !("data" in resData && resData.data != null && Array.isArray(resData.data)
            && resData.data[0] != null && typeof resData.data[0] === "object"
            && "attributes" in resData.data[0] && resData.data[0].attributes != null && typeof resData.data[0].attributes === "object"
            && "delete_date" in resData.data[0].attributes && typeof resData.data[0].attributes.delete_date === "string"
            && "download_url" in resData.data[0].attributes && typeof resData.data[0].attributes.download_url === "string"
            && "file_name" in resData.data[0].attributes && typeof resData.data[0].attributes.file_name === "string"
            && "file_size" in resData.data[0].attributes && typeof resData.data[0].attributes.file_size === "string"
            && "uid" in resData.data[0].attributes && typeof resData.data[0].attributes.uid === "string"
        )
    ) return { status: 500, result: null };
    // Successful, but no content. Probably shouldn't flag as failure, since it's quite unlikely that we will need the response data for purposes other than debugging.
    const resDataResult = resData.data[0].attributes;
    return {
        status: 200,
        result: {
            deleteDate: resDataResult.delete_date,
            downloadUrl: resDataResult.download_url,
            fileName: resDataResult.file_name,
            fileSize: resDataResult.file_size,
            uid: resDataResult.uid
        }
    }
}

export async function linkLargeAttachment({ sessionId, officeId }: HiworksAuthData, mailKey: string, attachmentLink: string): Promise<HiworksAPIResult<null>> {
    const res = await fetch("https://mail-api.office.hiworks.com/v2/mails/link-attachments", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "Content-Type": "application/json",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "body": JSON.stringify({
            attachment_link: attachmentLink,
            mail_serial: mailKey,
        }),
        "method": "POST"
    }).catch(_ => null);
    if (!res || res.status > 201) {
        return { status: res?.status ?? -1, result: null };
    }
    return {
        status: 200,
        result: null
    }
}

export async function hiworksSendEmail({ sessionId, officeId }: HiworksAuthData, receipients: string[], bcc: string[], cc: string[], subject: string, contentsHtml: string, files: HiworksAttachmentSource[] = []): Promise<HiworksAPIResult<string>> {
    const senderListRes = await fetch("https://mail-api.office.hiworks.com/v2/senders", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "body": null,
        "method": "GET"
    }).catch(_ => null);
    if (!senderListRes || senderListRes.status !== 200) return {
        status: senderListRes?.status ?? -1,
        result: `Failed to get the list of senders from the server: ${senderListRes?.status ?? -1}`
    }
    const senderList = await senderListRes.json().catch(_ => null);
    if (!senderList || typeof senderList != "object" || !("data" in senderList) || !(Array.isArray(senderList.data)) ||
        !(senderList.data[0]) || !("no" in senderList.data[0]) || typeof senderList.data[0].no !== "number") {
        return { status: 500, result: `The server returned malformed sender list data` }
    }
    const senderNo: number = senderList.data[0].no;
    const mailCertKeyReq = await fetchHiworksMailCertKey({ sessionId, officeId });
    if (!mailCertKeyReq.result) return { status: mailCertKeyReq.status, result: `Failed to get the mail cert key from the server` }
    const mailCertKey = mailCertKeyReq.result.mailCertKey;

    /*
     * ONE AT A TIME, not `Promise.all`.
     *
     * The parallel version multiplied the peak by the number of attachments: ten 100MB files meant
     * ten uploads in flight, each holding a chunk and a socket, and the failure mode was the whole
     * Lambda dying rather than one attachment failing. Sequential also makes the error list below
     * read in the order the person picked the files, and means a failure stops costing bandwidth
     * for the attachments after it.
     *
     * The cost is wall-clock: five 100MB files upload one after another. The send runs on a queue
     * worker with a 15-minute budget precisely so that is affordable.
     */
    const attachOne = async (file: HiworksAttachmentSource)
        : Promise<{ status: number, type: "normalAttachment", result: HiworksAttachmentResult | null, message: string } | { status: number, type: "largeAttachment", result: HiworksLargeFileUploadResult | null, message: string }> => {
        if (file.size <= 10000000) {
            try {
                const res = await attachFileToEmail({ sessionId, officeId }, mailCertKey, file)
                return { status: res.status, type: "normalAttachment", result: res.result, message: `${res.status > 299 ? `An error occurred while processing the request` : `Request successful`}` }
            } catch (fi: any) {
                return { status: -1, type: "normalAttachment", message: `${fi.message ?? "Unknown exception occurred"}`, result: null }
            }
        } else {
            try {
                const largeFileKey = await uploadLargeEmailAttachment({ sessionId, officeId }, mailCertKey, file)
                if (largeFileKey.status == 200 && largeFileKey.result) {
                    try {
                        const resx = await linkLargeAttachment({ sessionId, officeId }, mailCertKey, largeFileKey.result.downloadUrl);
                        return { status: resx.status, type: "largeAttachment", result: largeFileKey.result, message: `${resx.status > 299 ? `An error occurred while processing the request` : `Request successful`}` }
                    } catch (fi: any) {
                        return { status: -1, type: "largeAttachment", message: `${fi.message ?? "Unknown exception occurred while linking the attachment"}`, result: null }
                    }
                }
                return { status: largeFileKey.status, type: "largeAttachment", message: `An error occurred while processing the large attachment upload request`, result: null };
            } catch (fi: any) {
                return { status: -1, type: "largeAttachment", message: `${fi.message ?? "Unknown exception occurred while uploading the attachment"}`, result: null }
            }
        }
    };

    const filesAttachedResult: Awaited<ReturnType<typeof attachOne>>[] = [];
    for (const file of files) {
        const attached = await attachOne(file);
        filesAttachedResult.push(attached);
        // Stop at the first failure. Carrying on would upload gigabytes that the error list below
        // is about to discard anyway, and the mail is not going out either way.
        if (attached.status !== 200) break;
    }
    const fileSendErrList = filesAttachedResult.map(fi => fi.status !== 200 ? `[${fi.status} ${fi.message}` : null).filter(fi => !!fi);
    if (fileSendErrList.length > 0) {
        return {
            status: 500,
            result: fileSendErrList.join(", ")
        }
    }
    const filesAttached = filesAttachedResult.map(fi => fi.type === "largeAttachment" && fi.result ? fi.result : null).filter(fi => !!fi)
    const mailSendContentsHtmlWithAttachments = filesAttached.length > 0 ? HIWORKS_ATTACHMENT_TEMPLATE(filesAttached) + contentsHtml : contentsHtml;

    const preRes = await fetch("https://mail-api.office.hiworks.com/v2/mails/verify-send-type", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "Content-Type": "application/json;charset=UTF-8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "referrer": "https://mails.office.hiworks.com/",
        "body": JSON.stringify({
            "cert_key": mailCertKey,
            "sender_no": senderNo,
            "to": receipients,
            "cc": cc,
            "bcc": bcc,
            "subject": subject,
            "content": mailSendContentsHtmlWithAttachments,
            "is_important": false,
            "original_mail_no": null,
            "original_temp_part_id_list": [],
            "is_encrypt": false,
            "is_separate_send": false,
            "reserve_date": null,
            "is_text_mode": false,
            "is_reply": false,
            "is_forward": false,
            "response_target_mail_no": null,
            "is_receipt_confirm": true,
            "is_save": true
        }),
        "method": "POST",
        "mode": "cors",
        "credentials": "include"
    }).catch(_ => null);
    if (!preRes || preRes.status !== 200) return {
        status: preRes?.status ?? -1,
        result: preRes ? `An error occurred while making the pre-send request to the server` : `An exception was thrown while sending the pre-send request to the server`
    }

    const res = await fetch("https://mail-api.office.hiworks.com/v2/mails/send", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "Content-Type": "application/json;charset=UTF-8",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "referrer": "https://mails.office.hiworks.com/",
        "body": JSON.stringify({
            "cert_key": mailCertKey,
            "sender_no": senderNo,
            "to": receipients,
            "cc": cc,
            "bcc": bcc,
            "subject": subject,
            "content": mailSendContentsHtmlWithAttachments,
            "is_important": false,
            "original_mail_no": null,
            "original_temp_part_id_list": [],
            "is_encrypt": false,
            "is_separate_send": false,
            "reserve_date": null,
            "is_text_mode": false,
            "is_reply": false,
            "is_forward": false,
            "response_target_mail_no": null,
            "is_receipt_confirm": true,
            "is_save": true
        }),
        "method": "POST",
        "mode": "cors",
        "credentials": "include"
    }).catch(_ => null);
    return {
        status: res?.status ?? -1,
        result: res && res.status === 200 ? `Request successful` : res ? 'An error occurred while sending the mail send request to the server' : `An exception was thrown while sending the pre-send request to the server`
    }
}

/* Query the user's E-mail Inbox - 'b0' is the default, 'ALL RECEIVED' inbox. */
type HiworksEmailListApiResponse = {
    meta: {
        page: {
            limit: number,
            offset: number,
            total: number,
        }
    },
    data: HiworksEmailListItemServerResponse[]
}

type HiworksEmailConfidenceServerResponse = {
    spf: string,
    dkim: string,
    is_internal_mail: boolean,
    is_official_hiworks_mail: boolean,
    country_code: string,
    sender_ip: string,
    authenticated_address: string,
    from_address: string,
    auth_type: string,
    recipient_tag: string,
    receipt_note: string,
    is_impostor_mail: boolean,
    is_warning_mail: boolean
}

type HiworksEmailListItemServerResponse = {
    no: number,
    address_no: number,
    mailbox_id: string,
    from: string,
    to_address: string[],
    cc_address: string[],
    bcc_address: string[],
    return_path: string,
    is_important: boolean,
    received_date: string, // "2026-08-02T21:04:01Z"
    subject: string,
    file_attached: boolean,
    size: number, // in bytes
    memo: string,
    is_new: boolean,
    reply_status: string,
    is_starred: boolean,
    confidence: HiworksEmailConfidenceServerResponse,
}

export type HiworksEmailConfidenceData = {
    spf: string,
    dkim: string,
    isInternal: boolean,
    isHiworksOfficialMail: boolean,
    countryCode: string,
    senderIp: string,
    authenticatedAddress: string,
    fromAddress: string,
    authType: string,
    recipientTag: string,
    receiptNote: string,
    isImpostorMail: boolean,
    isWarningMail: boolean
}

export interface HiworksEmailListItem {
    mailNo: number,
    addressNo: number,
    mailboxId: string,
    sender: string,
    recipients: string[],
    ccAddresses: string[],
    bccAddresses: string[],
    returnPath: string,
    isImportant: boolean,
    receivedDate: Date, // "2026-08-02T21:04:01Z"
    subject: string,
    hasAttachments: boolean,
    size: number, // in bytes
    memo: string,
    isNew: boolean,
    replyStatus: string,
    isStarred: boolean,
    confidence: HiworksEmailConfidenceData,
}
export interface HiworksEmailList {
    total: number,
    pageSize: number,
    offset: number,
    data: HiworksEmailListItem[]
}

export async function getHiworksEmailList(
    { sessionId, officeId }: HiworksAuthData,
    mailboxId: string = "b0",
    addressNo: number = 0,
    resultsPerPage: number = 30,
    offset: number = 0,
    sortAsc: boolean = false
): Promise<HiworksAPIResult<HiworksEmailList | null>> {
    try {
        const res = await fetch(`https://mail-api.office.hiworks.com/v2/mails/search?page[limit]=${resultsPerPage}&page[offset]=${offset}&sort[received_date]=${sortAsc ? 'asc' : 'desc'}&with=mail_send_option`,
            {
                headers: {
                    ...REQUEST_HEADERS_BASE,
                    Accept: "application/json;charset=UTF-8",
                    "Content-Type": "application/json;charset=UTF-8",
                    Priority: "u=1, i",
                    "x-skip-session-refresh": "true",
                    Cookie: `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
                    Referer: "https://mails.office.hiworks.com/"
                },
                body: `{\"address_no\":${addressNo},\"mailbox_id\":\"${mailboxId}\"}`,
                method: "POST"
            }
        );
        if (res.status !== 200) {
            return { status: res.status, result: null }
        }
        const resultData = (await res.json()) as HiworksEmailListApiResponse
        if (
            !resultData ||
            typeof resultData !== "object" ||
            !resultData.data ||
            !resultData.meta ||
            !resultData.meta.page ||
            typeof resultData.meta.page.limit !== "number" ||
            typeof resultData.meta.page.offset !== "number" ||
            typeof resultData.meta.page.total !== "number" ||
            !Array.isArray(resultData.data)
        ) {
            return { status: 500, result: null }
        }
        const mappedDataOriginal: (HiworksEmailListItem | null)[] = resultData.data.map(fi => {
            const mailNo = ("no" in fi && typeof fi.no === "number") ? fi.no : null;
            // `fi.address_no`, and a NUMBER. This read `typeof fi.no === "string"` - `no` is the
            // mail number and is numeric, so the guard was never true, every item mapped to null,
            // and the `some(fi => fi == null)` below turned every list request into a 500.
            const addressNo = ("address_no" in fi && typeof fi.address_no === "number") ? fi.address_no : null;
            const mailboxId = ("mailbox_id" in fi && typeof fi.mailbox_id === "string") ? fi.mailbox_id : null;
            const sender = ("from" in fi && typeof fi.from === "string") ? fi.from : null;
            const recipients = ("to_address" in fi && Array.isArray(fi.to_address) && (fi.to_address.length === 0 || fi.to_address.every(e => typeof e === "string"))) ? fi.to_address : null;
            const ccAddresses = ("cc_address" in fi && Array.isArray(fi.cc_address) && (fi.cc_address.length === 0 || fi.cc_address.every(e => typeof e === "string"))) ? fi.cc_address : null;
            const bccAddresses = ("bcc_address" in fi && Array.isArray(fi.bcc_address) && (fi.bcc_address.length === 0 || fi.bcc_address.every(e => typeof e === "string"))) ? fi.bcc_address : null;
            const returnPath = ("from" in fi && typeof fi.from === "string") ? fi.from : null;
            const isImportant = ("is_important" in fi && typeof fi.is_important === "boolean") ? fi.is_important : null;
            const receivedDate = ("received_date" in fi && typeof fi.received_date === "string") ? new Date(fi.received_date) : null
            const subject = ("subject" in fi && typeof fi.subject === "string") ? fi.subject : null;
            const hasAttachments = ("file_attached" in fi && typeof fi.file_attached === "boolean") ? fi.file_attached : null;
            const size = ("size" in fi && typeof fi.size === "number") ? fi.size : null;
            const memo = ("memo" in fi && typeof fi.memo === "string") ? fi.memo : null;
            const isNew = ("is_new" in fi && typeof fi.is_new === "boolean") ? fi.is_new : null;
            const replyStatus = ("reply_status" in fi && typeof fi.reply_status === "string") ? fi.reply_status : null;
            const isStarred = ("is_starred" in fi && typeof fi.is_starred === "boolean") ? fi.is_starred : null;
            const confidence: HiworksEmailConfidenceData = {
                spf: fi.confidence?.spf ?? "",
                dkim: fi.confidence?.dkim ?? "",
                isInternal: fi.confidence?.is_internal_mail ?? false,
                isHiworksOfficialMail: fi.confidence?.is_official_hiworks_mail ?? false,
                countryCode: fi.confidence?.country_code ?? "",
                senderIp: fi.confidence?.sender_ip ?? "",
                authenticatedAddress: fi.confidence?.authenticated_address ?? "",
                fromAddress: fi.confidence?.from_address ?? "",
                authType: fi.confidence?.auth_type ?? "",
                recipientTag: fi.confidence?.recipient_tag ?? "",
                receiptNote: fi.confidence?.receipt_note ?? "",
                isImpostorMail: fi.confidence?.is_impostor_mail ?? false,
                isWarningMail: fi.confidence?.is_warning_mail ?? false,
            }
            if (
                mailNo === null ||
                addressNo === null ||
                mailboxId === null ||
                sender === null ||
                recipients === null ||
                ccAddresses === null ||
                bccAddresses === null ||
                returnPath === null ||
                isImportant === null ||
                receivedDate === null ||
                subject === null ||
                hasAttachments === null ||
                size === null ||
                memo === null ||
                isNew === null ||
                replyStatus === null ||
                isStarred === null
            ) { return null };
            return { mailNo, addressNo, mailboxId, sender, recipients, ccAddresses, bccAddresses, returnPath, isImportant, receivedDate, subject, hasAttachments, size, memo, isNew, replyStatus, isStarred, confidence }
        })
        if (mappedDataOriginal.some(fi => fi == null)) {
            return { status: 500, result: null }
        }
        return {
            status: 200, result:
            {
                total: resultData.meta.page.total,
                pageSize: resultData.meta.page.limit,
                offset: resultData.meta.page.offset,
                data: mappedDataOriginal.filter(fi => !!fi)
            }
        }
    } catch (err) {
        return { status: -1, result: null }
    }
}

/* Fetch an E=mail item from the server, with the contents and the attachment information. */
type HiworksEmailAttachmentServerResponse = {
    part_id: string, name: string, content_id: string, size: number,
    content_type: string, cid_uri: string, cid: boolean
}
type HiworksEmailMessageServerResponse = {
    content: string,
    text_content: string,
    attachments: HiworksEmailAttachmentServerResponse[]
}
type HiworksEmailAuthInfoServerResponse = {
    auth_type: string,
    sender_ip: string,
    sender_address: string,
    authenticated_address: string,
    is_official_hiworks_mail: boolean,
    spf: string,
    dkim: string,
    receipt_note: string,
    is_internal_mail: boolean,
    is_impostor_mail: boolean,
    is_warning_mail: boolean
}
type HiworksEmailItemServerResponse = {
    no: number,
    mailbox_id: string,
    from: string,
    to_address: string[],
    cc_address: string[],
    bcc_address: string[],
    return_path: string,
    is_important: boolean,
    received_date: string, // 2026-08-02T21:04:01Z
    subject: string,
    file_attached: boolean,
    size: number, // in bytes
    memo: string,
    is_new: boolean,
    reply_status: string,
    is_starred: boolean,
    mail_auth: HiworksEmailAuthInfoServerResponse,
    message: HiworksEmailMessageServerResponse
}

export type HiworksEmailAttachmentData = {
    partId: string,
    name: string,
    contentId: string,
    size: number,
    contentType: string,
    cidUrl: string,
    cid: boolean
}
export type HiworksEmailAuthInfoData = {
    authType: string,
    senderIp: string,
    senderAddress: string,
    authenticatedAddress: string,
    isOfficialHiworksMail: boolean,
    spf: string,
    dkim: string,
    receiptNote: string,
    isInternalMail: boolean,
    isImpostorMail: boolean,
    isWarningMail: boolean
}
export type HiworksEmailItem = {
    mailNo: number,
    mailboxId: string,
    sender: string,
    recipients: string[],
    ccAddresses: string[],
    bccAddresses: string[],
    returnPath: string,
    isImportant: boolean,
    receivedDate: Date, // 2026-08-02T21:04:01Z
    subject: string,
    hasAttachments: boolean,
    size: number, // in bytes
    memo: string,
    isNew: boolean,
    replyStatus: string,
    isStarred: boolean,
    mailAuth: HiworksEmailAuthInfoData,
    content: string,
    textContent: string,
    attachments: HiworksEmailAttachmentData[]
}

export async function getHiworksEmailItem(
    { sessionId, officeId }: HiworksAuthData,
    emailId: string
): Promise<HiworksAPIResult<HiworksEmailItem | null>> {
    try {
        const res = await fetch(`https://mail-api.office.hiworks.com/v2/mails/${emailId}`,
            {
                headers: {
                    ...REQUEST_HEADERS_BASE,
                    Accept: "application/json;charset=UTF-8",
                    "Content-Type": "application/json;charset=UTF-8",
                    Priority: "u=1, i",
                    "x-skip-session-refresh": "true",
                    Cookie: `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
                    Referer: "https://mails.office.hiworks.com/"
                },
                method: "GET"
            }
        );
        if (res.status !== 200) {
            return { status: res.status, result: null }
        }
        const resultData = (await res.json()) as { data: HiworksEmailItemServerResponse }
        if (
            !resultData ||
            typeof resultData !== "object" ||
            !(typeof resultData.data === "object") ||
            !resultData.data ||
            !("message" in resultData.data) ||
            !(typeof resultData.data.message === "object") ||
            !resultData.data.message
        ) {
            return { status: 500, result: null }
        }
        const mailNo = ("no" in resultData.data && typeof resultData.data.no === "number") ? resultData.data.no : null;
        const mailboxId = ("mailbox_id" in resultData.data && typeof resultData.data.mailbox_id === "string") ? resultData.data.mailbox_id : null;
        const sender = ("from" in resultData.data && typeof resultData.data.from === "string") ? resultData.data.from : null;
        const recipients = ("to_address" in resultData.data && Array.isArray(resultData.data.to_address) && (resultData.data.to_address.length === 0 || resultData.data.to_address.every(e => typeof e === "string"))) ? resultData.data.to_address : null;
        const ccAddresses = ("cc_address" in resultData.data && Array.isArray(resultData.data.cc_address) && (resultData.data.cc_address.length === 0 || resultData.data.cc_address.every(e => typeof e === "string"))) ? resultData.data.cc_address : null;
        const bccAddresses = ("bcc_address" in resultData.data && Array.isArray(resultData.data.bcc_address) && (resultData.data.bcc_address.length === 0 || resultData.data.bcc_address.every(e => typeof e === "string"))) ? resultData.data.bcc_address : null;
        const returnPath = ("from" in resultData.data && typeof resultData.data.from === "string") ? resultData.data.from : null;
        const isImportant = ("is_important" in resultData.data && typeof resultData.data.is_important === "boolean") ? resultData.data.is_important : null;
        const receivedDate = ("received_date" in resultData.data && typeof resultData.data.received_date === "string") ? new Date(resultData.data.received_date) : null
        const subject = ("subject" in resultData.data && typeof resultData.data.subject === "string") ? resultData.data.subject : null;
        const hasAttachments = ("file_attached" in resultData.data && typeof resultData.data.file_attached === "boolean") ? resultData.data.file_attached : null;
        const size = ("size" in resultData.data && typeof resultData.data.size === "number") ? resultData.data.size : null;
        const memo = ("memo" in resultData.data && typeof resultData.data.memo === "string") ? resultData.data.memo : null;
        const isNew = ("is_new" in resultData.data && typeof resultData.data.is_new === "boolean") ? resultData.data.is_new : null;
        const replyStatus = ("reply_status" in resultData.data && typeof resultData.data.reply_status === "string") ? resultData.data.reply_status : null;
        const isStarred = ("is_starred" in resultData.data && typeof resultData.data.is_starred === "boolean") ? resultData.data.is_starred : null;
        // `typeof x` on its own is always a non-empty string, so both of these were accepting any
        // type - including an object, which would then be concatenated into an outgoing mail as
        // "[object Object]". Compared properly now.
        const content = ("content" in resultData.data.message && typeof resultData.data.message.content === "string") ? resultData.data.message.content : null;
        const textContent = ("text_content" in resultData.data.message && typeof resultData.data.message.text_content === "string") ? resultData.data.message.text_content : null;
        const attachments: HiworksEmailAttachmentData[] | null = Array.isArray(resultData.data.message.attachments) && (
            resultData.data.message.attachments.length === 0 || resultData.data.message.attachments.every(fi => typeof fi.cid === "boolean" && typeof fi.cid_uri === "string" && typeof fi.content_id === "string" && typeof fi.content_type === "string" && typeof fi.name === "string" && typeof fi.part_id === "string" && typeof fi.size === "number")
        ) ? resultData.data.message.attachments.map(fi => ({
            partId: fi.part_id,
            cid: fi.cid,
            contentType: fi.content_type,
            contentId: fi.content_id,
            cidUrl: fi.cid_uri,
            name: fi.name,
            size: fi.size
        })) : null;
        if (
            mailNo === null ||
            mailboxId === null ||
            sender === null ||
            recipients === null ||
            ccAddresses === null ||
            bccAddresses === null ||
            returnPath === null ||
            isImportant === null ||
            receivedDate === null ||
            subject === null ||
            hasAttachments === null ||
            size === null ||
            memo === null ||
            isNew === null ||
            replyStatus === null ||
            isStarred === null ||
            content === null ||
            textContent === null ||
            attachments === null
        ) { return { result: null, status: 500 } };
        const mailAuth: HiworksEmailAuthInfoData = {
            authType: resultData.data.mail_auth?.auth_type ?? "",
            senderIp: resultData.data.mail_auth?.sender_ip ?? "",
            senderAddress: resultData.data.mail_auth?.sender_address ?? "",
            authenticatedAddress: resultData.data.mail_auth?.authenticated_address ?? "",
            isOfficialHiworksMail: resultData.data.mail_auth?.is_official_hiworks_mail ?? false,
            spf: resultData.data.mail_auth?.spf ?? "",
            dkim: resultData.data.mail_auth?.dkim ?? "",
            receiptNote: resultData.data.mail_auth?.receipt_note ?? "",
            isInternalMail: resultData.data.mail_auth?.is_internal_mail ?? false,
            isImpostorMail: resultData.data.mail_auth?.is_impostor_mail ?? false,
            isWarningMail: resultData.data.mail_auth?.is_warning_mail ?? false
        }
        return { status: 200, result: { mailAuth, mailNo, mailboxId, sender, recipients, ccAddresses, bccAddresses, returnPath, isImportant, receivedDate, subject, hasAttachments, size, memo, isNew, replyStatus, isStarred, content, textContent, attachments } }
    } catch (err) {
        return { status: -1, result: null }
    }
}