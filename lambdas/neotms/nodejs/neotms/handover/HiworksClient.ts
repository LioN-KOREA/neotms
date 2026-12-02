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

import type { Readable } from "node:stream";
import { multipartStream } from "../../utils/MultipartStream.js";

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
    const resData = await res.json().catch(_ => null)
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
    fileName : string,
    contentType : string,
    size : number,
    open : () => Promise<Readable>,
}

export interface HiworksAttachmentResult {
    no : number,
    mailSerial : string,
    name : string,
    fileSize : number,
    createdAt : string,
    cid : boolean,
}

export async function attachFileToEmail({ sessionId, officeId }: HiworksAuthData, mailKey : string, fileToAttach : HiworksAttachmentSource): Promise<HiworksAPIResult<HiworksAttachmentResult | null>> {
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
            no : resData.data.no,
            mailSerial : resData.data.mail_serial,
            name : resData.data.name,
            fileSize : resData.data.file_size,
            createdAt : resData.data.created_at,
            cid : resData.data.cid
        }
    }
}

export const HIWORKS_ATTACHMENT_TEMPLATE : (files : HiworksLargeFileUploadResult[]) => string = (files) => `<div class="se-contents" role="textbox" style="box-sizing: content-box; font-family: &quot;맑은 고딕&quot;; font-size: 16px; line-height: 1.6;" data-document-fixed-width="false"><div class="se-div"><p style="margin: 0px;"><span>대용량 첨부파일 ${files.length}개 - 다운로드 기한 :&nbsp;</span><span>${`${files[0]?.deleteDate ?? "발송일로부터 14일"}`}</span><span>&nbsp;/ 최대&nbsp;</span><span>500</span><span>회 가능</span></p>${files.map(file => `<div class="se-div"><p style="margin: 0px;"><span class="se-drawing-object-wrapper se-image" style="text-indent: 0px; vertical-align: text-bottom; display: inline-block;"><img style="vertical-align: bottom; width: 16px; height: 16px;" src="https://static.hiworks.com/office/static/images/file_icon/pdf.png" width="16" height="16"></span><span>&nbsp;</span><a style="text-decoration: none; font-size: 14px; color: rgb(22, 63, 199);" data-href="${file.downloadUrl}" target="_blank" href="${file.downloadUrl}"><span>${file.fileName} (${file.fileSize}바이트)&nbsp;</span></a></p></div>`)}</div><hr><div class="se-div \&quot;se-contents\&quot;" data-document-fixed-width="\&quot;false\&quot;" role="\&quot;textbox\&quot;"><p style="margin: 0px;"><br></p></div></div>`
export interface HiworksLargeFileUploadResult {
    deleteDate : string,
    downloadUrl : string,
    fileName : string,
    fileSize : string,
    uid : string,
}
export async function uploadLargeEmailAttachment({ sessionId, officeId }: HiworksAuthData, mailKey : string, fileToAttach : HiworksAttachmentSource): Promise<HiworksAPIResult<HiworksLargeFileUploadResult | null>> {
    // The large-file path is the one that made streaming necessary: these are the attachments over
    // 10MB, and the whole point of routing them to the filebox is that they are big.
    const multipart = multipartStream({ serial_key: mailKey }, {
        field: "Filedata",
        fileName: fileToAttach.fileName,
        contentType: fileToAttach.contentType,
        size: fileToAttach.size,
        body: await fileToAttach.open(),
    });
    const res = await fetch("https://filebox-api.hiworks.com/api/upload", {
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
            deleteDate : resDataResult.delete_date,
            downloadUrl : resDataResult.download_url,
            fileName : resDataResult.file_name,
            fileSize : resDataResult.file_size,
            uid : resDataResult.uid
        }
    }
}

export async function linkLargeAttachment({ sessionId, officeId }: HiworksAuthData, mailKey : string, attachmentLink : string): Promise<HiworksAPIResult<null>> {
    const res = await fetch("https://mail-api.office.hiworks.com/v2/mails/link-attachments", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "Content-Type" : "application/json",
            "priority": "u=1, i",
            "Cookie": `PHPSESSID=${sessionId}; h_officeId=${officeId}`,
            "Origin": "https://mails.office.hiworks.com",
            "Referer": "https://mails.office.hiworks.com/"
        },
        "body": JSON.stringify({
            attachment_link : attachmentLink,
            mail_serial : mailKey,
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

export async function hiworksSendEmail({ sessionId, officeId }: HiworksAuthData, receipients: string[], bcc: string[], cc: string[], subject: string, contentsHtml: string, files : HiworksAttachmentSource[] = []): Promise<HiworksAPIResult<string>> {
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
    const senderNo : number = senderList.data[0].no;
    const mailCertKeyReq = await fetchHiworksMailCertKey({sessionId, officeId});
    if (!mailCertKeyReq.result) return { status : mailCertKeyReq.status, result : `Failed to get the mail cert key from the server` }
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
    const attachOne = async (file : HiworksAttachmentSource)
     : Promise<{ status : number, type : "normalAttachment", result : HiworksAttachmentResult | null, message : string } | { status : number, type : "largeAttachment", result : HiworksLargeFileUploadResult | null, message : string }> => {
        if (file.size <= 10000000) {
            try {
                const res = await attachFileToEmail({sessionId, officeId}, mailCertKey, file)
                return { status : res.status, type : "normalAttachment", result : res.result, message : `${res.status > 299 ? `An error occurred while processing the request` :   `Request successful`}` }
            } catch (fi : any) {
                return { status : -1, type : "normalAttachment", message : `${fi.message ?? "Unknown exception occurred"}`, result : null }
            }
        } else {
            try {
                const largeFileKey = await uploadLargeEmailAttachment({sessionId, officeId}, mailCertKey, file)
                if (largeFileKey.status == 200 && largeFileKey.result) {
                    try {
                        const resx = await linkLargeAttachment({sessionId, officeId}, mailCertKey, largeFileKey.result.downloadUrl);
                        return { status : resx.status, type : "largeAttachment", result : largeFileKey.result, message : `${resx.status > 299 ? `An error occurred while processing the request` : `Request successful`}` }
                    } catch (fi : any) {
                        return { status : -1, type : "largeAttachment", message : `${fi.message ?? "Unknown exception occurred while linking the attachment"}`, result : null }
                    }
                }
                return { status : largeFileKey.status, type : "largeAttachment", message : `An error occurred while processing the large attachment upload request`, result : null };
            } catch (fi : any) {
                return { status : -1, type : "largeAttachment", message : `${fi.message ?? "Unknown exception occurred while uploading the attachment"}`, result : null }
            }
        }
    };

    const filesAttachedResult : Awaited<ReturnType<typeof attachOne>>[] = [];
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
            status : 500,
            result : fileSendErrList.join(", ")
        }
    }
    const filesAttached = filesAttachedResult.map(fi => fi.type === "largeAttachment" && fi.result ? fi.result : null).filter(fi => !!fi)
    const mailSendContentsHtmlWithAttachments = filesAttached.length > 0 ? HIWORKS_ATTACHMENT_TEMPLATE(filesAttached) + contentsHtml : contentsHtml;

    const preRes = await fetch("https://mail-api.office.hiworks.com/v2/mails/verify-send-type", {
        "headers": {
            ...REQUEST_HEADERS_BASE,
            "Accept": "application/json;charset=UTF-8",
            "Accept-Language": "ko,en;q=0.9,en-US;q=0.8",
            "Content-Type" : "application/json;charset=UTF-8",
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
            "Content-Type" : "application/json;charset=UTF-8",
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