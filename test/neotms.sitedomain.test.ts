// SPDX-License-Identifier: MIT
//
// The console's custom hostname: `-c domain=` and `-c acmCertificate=`.
//
// What makes this worth testing is not the two lines that put an alias on the distribution. It is
// that the hostname is ALSO the origin the API compares incoming `Origin` headers against, the
// origin the attachment bucket's CORS rules name, and the base of every link in outgoing mail. Get
// the alias right and any one of those three wrong and the console loads perfectly and then fails
// at a save, an upload, or a translator's download link - three failures that produce no log line
// in this account, because a refused CORS preflight is a decision the BROWSER makes.
//
// So most of what follows reads the synthesised template looking for the hostname in the places it
// has to appear, rather than only where it obviously does.

import * as cdk from "aws-cdk-lib/core";
import { Match, Template } from "aws-cdk-lib/assertions";
import {
  NEOTMS_CONFIGS,
  resolveSiteDomain,
  resolveStageConfig,
  type NeotmsSiteDomainResolution,
  type NeotmsStageConfig,
} from "../infra/config/NeotmsConfig.js";
import { NeotmsStack } from "../infra/stacks/neotms-stack.js";

const DOMAIN = "tms.example.com";
const CERT = "arn:aws:acm:us-east-1:123456789012:certificate/11111111-2222-3333-4444-555555555555";

/** A context lookup backed by a plain object, the way `app.node` is by `-c` flags. */
const ctx = (values: Record<string, unknown>) => ({
  tryGetContext: (key: string) => values[key],
});

describe("resolveSiteDomain", () => {
  test("neither flag means the CloudFront address", () => {
    expect(resolveSiteDomain(ctx({}))).toEqual({ kind: "cloudfront" });
    // and with no context at all, which is how a config literal is used in tests
    expect(resolveSiteDomain(undefined)).toEqual({ kind: "cloudfront" });
  });

  /*
   * The half-filled command line is the case the feature is judged on. Falling back is what was
   * asked for; falling back SILENTLY is how someone concludes the flag does not work, so the
   * resolution has to carry enough for NeotmsSite to say which half is missing.
   */
  test("one flag without the other falls back, and says which is missing", () => {
    expect(resolveSiteDomain(ctx({ domain: DOMAIN }))).toEqual({
      kind: "incomplete",
      given: "domain",
      missing: "acmCertificate",
    });
    expect(resolveSiteDomain(ctx({ acmCertificate: CERT }))).toEqual({
      kind: "incomplete",
      given: "acmCertificate",
      missing: "domain",
    });
  });

  test("both flags give a custom domain", () => {
    expect(resolveSiteDomain(ctx({ domain: DOMAIN, acmCertificate: CERT }))).toEqual({
      kind: "custom",
      domainName: DOMAIN,
      certificateArn: CERT,
    });
  });

  /*
   * The two things people actually paste: a browser address bar, and a hostname someone typed in
   * capitals. An alias containing `https://` or a trailing slash is not rejected by CloudFront in
   * any way the operator would connect back to this flag.
   */
  test("a pasted URL is reduced to its host", () => {
    for (const given of [`https://${DOMAIN}`, `https://${DOMAIN}/`, `HTTPS://TMS.EXAMPLE.COM/`]) {
      expect(resolveSiteDomain(ctx({ domain: given, acmCertificate: CERT }))).toMatchObject({
        kind: "custom",
        domainName: DOMAIN,
      });
    }
  });

  test("a wildcard is refused, because it also has to be a URL", () => {
    expect(() => resolveSiteDomain(ctx({ domain: "*.example.com", acmCertificate: CERT }))).toThrow(
      /wildcard cannot be used/i,
    );
  });

  test("something that is not a hostname is refused", () => {
    for (const bad of ["tms", "tms.example.com/console", "not a domain", "192.168.0.1"]) {
      expect(() => resolveSiteDomain(ctx({ domain: bad, acmCertificate: CERT }))).toThrow(
        /not a hostname/i,
      );
    }
  });

  /*
   * The single most likely mistake, and the one with the worst native error: CloudFront reads
   * certificates from us-east-1 only, but this stack deploys to ap-northeast-2, so the certificate
   * someone requests without thinking about it is in Seoul. CloudFormation then fails minutes into
   * the deploy saying the certificate was not found, which reads like a typo.
   */
  test("a certificate outside us-east-1 is refused, naming the region", () => {
    const seoul = CERT.replace("us-east-1", "ap-northeast-2");
    expect(() => resolveSiteDomain(ctx({ domain: DOMAIN, acmCertificate: seoul }))).toThrow(
      /ap-northeast-2.*us-east-1/s,
    );
  });

  test("a malformed certificate ARN is refused", () => {
    for (const bad of [
      "not-an-arn",
      "arn:aws:acm:us-east-1:123456789012:certificate/",
      // an IAM server certificate, which CloudFront also accepts but this flag does not
      "arn:aws:iam::123456789012:server-certificate/tms",
    ]) {
      expect(() => resolveSiteDomain(ctx({ domain: DOMAIN, acmCertificate: bad }))).toThrow(
        /not an ACM certificate ARN|is in /i,
      );
    }
  });

  test("resolveStageConfig carries the resolution onto the config", () => {
    const config = resolveStageConfig("prod", ctx({ domain: DOMAIN, acmCertificate: CERT }));
    expect(config.siteDomain).toEqual({ kind: "custom", domainName: DOMAIN, certificateArn: CERT });
    /*
     * Absent, not `{ kind: "cloudfront" }`. Both consumers coalesce the two, and leaving the key
     * off is what keeps "no context returns the committed stage config unchanged" true - which
     * `neotms.test.ts` asserts by deep equality against the config literal.
     */
    expect(resolveStageConfig("prod", ctx({})).siteDomain).toBeUndefined();
  });
});

function synthWith(siteDomain: NeotmsSiteDomainResolution | undefined): Template {
  const app = new cdk.App();
  const config: NeotmsStageConfig = { ...NEOTMS_CONFIGS.prod, siteDomain };
  const stack = new NeotmsStack(app, "TestStack", {
    config,
    env: { account: "123456789012", region: "ap-northeast-2" },
  });
  return Template.fromStack(stack);
}

describe("the distribution", () => {
  test("without a domain it carries no alias and no ACM certificate", () => {
    const template = synthWith(undefined);
    /*
     * Both keys absent, not set to a default. CDK emits no `ViewerCertificate` block at all when
     * there is no custom certificate - CloudFront then serves `*.cloudfront.net` with its own - so
     * asserting `CloudFrontDefaultCertificate: true` here would be asserting a key that is never
     * written and would pass against a distribution that had lost its certificate entirely.
     */
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Aliases: Match.absent(),
        ViewerCertificate: Match.absent(),
      }),
    });
  });

  test("with a domain it carries the alias, the certificate and a TLS 1.2 floor", () => {
    const template = synthWith({ kind: "custom", domainName: DOMAIN, certificateArn: CERT });
    template.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        Aliases: [DOMAIN],
        ViewerCertificate: Match.objectLike({
          AcmCertificateArn: CERT,
          MinimumProtocolVersion: "TLSv1.2_2021",
          SslSupportMethod: "sni-only",
        }),
      }),
    });
  });

  /*
   * `minimumProtocolVersion` is ignored on the default certificate and CDK warns when it is set
   * anyway. The warning matters here beyond tidiness: it would sit permanently beside
   * `neotms:site-not-built`, which is the warning that stops a bare `cdk deploy` from replacing a
   * working console with a placeholder page.
   */
  test("the TLS floor is not asserted on the default certificate, where it does nothing", () => {
    const template = synthWith(undefined);
    const distributions = template.findResources("AWS::CloudFront::Distribution");
    for (const d of Object.values(distributions)) {
      const viewer = (d.Properties as { DistributionConfig: { ViewerCertificate?: object } })
        .DistributionConfig.ViewerCertificate;
      expect(viewer ?? {}).not.toHaveProperty("MinimumProtocolVersion");
    }
  });
});

/*
 * The hostname has to reach three other places, none of which is the distribution.
 *
 * These assertions read the whole template as text. The values are built at deploy time from
 * `distributionDomainName`, so in the template they are `Fn::Join` fragments rather than strings -
 * which a `hasResourceProperties` matcher cannot see through, but which still contain the literal
 * hostname.
 */
describe("the hostname reaches everything that compares against it", () => {
  const withDomain = () =>
    JSON.stringify(synthWith({ kind: "custom", domainName: DOMAIN, certificateArn: CERT }).toJSON());

  test("the API's CORS allow-list names the custom domain", () => {
    expect(withDomain()).toContain(`https://${DOMAIN}`);
  });

  /*
   * And still names the CloudFront one. That address keeps answering whatever the alias says -
   * there is no way to switch it off - so dropping it from the allow-list would not make it
   * unreachable, it would make it load the console and then fail every save. It is also the only
   * address that proves a deploy before DNS is moved.
   */
  test("the CloudFront address stays on the allow-list beside it", () => {
    const template = synthWith({ kind: "custom", domainName: DOMAIN, certificateArn: CERT });
    const fns = template.findResources("AWS::Lambda::Function");
    const env = Object.values(fns)
      .map((f) => (f.Properties as { Environment?: { Variables?: Record<string, unknown> } }).Environment?.Variables)
      .find((v) => v && "NEOTMS_ALLOWED_ORIGIN_URLS" in v);
    expect(env).toBeDefined();
    const allowed = JSON.stringify(env!.NEOTMS_ALLOWED_ORIGIN_URLS);
    expect(allowed).toContain(DOMAIN);
    // the token for the distribution's own domain, which only appears if it is still in the list
    expect(allowed).toContain("DomainName");
  });

  test("mail links use the custom domain, not the CloudFront one", () => {
    const template = synthWith({ kind: "custom", domainName: DOMAIN, certificateArn: CERT });
    const fns = template.findResources("AWS::Lambda::Function");
    const env = Object.values(fns)
      .map((f) => (f.Properties as { Environment?: { Variables?: Record<string, unknown> } }).Environment?.Variables)
      .find((v) => v && "NEOTMS_PUBLIC_BASE_URL" in v);
    expect(env).toBeDefined();
    /*
     * A plain string, not a Fn::Join - which is the point. If this were still built from
     * `distributionDomainName` it would be an object here, and every attachment link mailed to a
     * translator would carry the cloudfront.net address.
     */
    expect(env!.NEOTMS_PUBLIC_BASE_URL).toBe(`https://${DOMAIN}`);
  });

  /*
   * The attachment bucket. A missing origin here is the quietest failure in the stack: the browser
   * reports a bare network error, and S3 writes no access-log entry and no 4xx metric for a refused
   * preflight, so the upload looks like the function's fault or the user's connection.
   */
  test("the attachment bucket's CORS rules name the custom domain", () => {
    const template = synthWith({ kind: "custom", domainName: DOMAIN, certificateArn: CERT });
    const buckets = template.findResources("AWS::S3::Bucket");
    const rules = Object.values(buckets)
      .flatMap(
        (b) =>
          (b.Properties as { CorsConfiguration?: { CorsRules?: { AllowedOrigins?: unknown[] }[] } })
            .CorsConfiguration?.CorsRules ?? [],
      );
    expect(JSON.stringify(rules)).toContain(`https://${DOMAIN}`);
  });
});

describe("the warnings", () => {
  /*
   * Read off the synthesised assembly rather than through `Annotations`, which has matchers for
   * asserting a warning exists but none for listing them.
   */
  const messages = (siteDomain: NeotmsSiteDomainResolution, overrides: Partial<NeotmsStageConfig> = {}): string => {
    const app = new cdk.App();
    const stack = new NeotmsStack(app, "TestStack", {
      config: { ...NEOTMS_CONFIGS.prod, siteDomain, ...overrides },
      env: { account: "123456789012", region: "ap-northeast-2" },
    });
    const assembly = app.synth({ force: true });
    return JSON.stringify(assembly.getStackArtifact(stack.artifactId).messages);
  };

  test("half a command line warns, and names the missing flag", () => {
    const text = messages({ kind: "incomplete", given: "domain", missing: "acmCertificate" });
    expect(text).toContain("acmCertificate");
    expect(text).toContain("cloudfront.net");
  });

  /*
   * Moving the console to a domain does not move the OIDC redirect URIs, which are their own flags.
   * The result is a console that loads, a sign-in button that works, an LPX login page that
   * appears - and a callback refused on LPX's side, with nothing in this account's logs.
   */
  test("a redirect URI left on another host warns", () => {
    const text = messages(
      { kind: "custom", domainName: DOMAIN, certificateArn: CERT },
      {
        auth: {
          ...NEOTMS_CONFIGS.prod.auth,
          oidcRedirectUri: "https://d111111abcdef8.cloudfront.net/auth/callback",
        },
      },
    );
    expect(text).toContain("redirect_uri mismatch");
  });

  test("a redirect URI already on the domain does not warn", () => {
    const text = messages(
      { kind: "custom", domainName: DOMAIN, certificateArn: CERT },
      {
        auth: {
          ...NEOTMS_CONFIGS.prod.auth,
          oidcRedirectUri: `https://${DOMAIN}/auth/callback`,
          oidcPostLogoutRedirectUri: `https://${DOMAIN}/auth/logout`,
        },
      },
    );
    expect(text).not.toContain("redirect_uri mismatch");
  });
});
