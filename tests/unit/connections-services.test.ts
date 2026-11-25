import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import { problemsOf } from '../../server/src/features/connections/definition.ts';
import { buildRequest } from '../../server/src/features/connections/mapping.ts';
import { presignV4, signV4 } from '../../server/src/features/connections/sigv4.ts';
import { signatureHolds } from '../../server/src/features/connections/webhook.ts';
import { parseXml } from '../../server/src/features/connections/xml.ts';

const catalog = new ServiceCatalog(null);
const svc = (id: string) => catalog.get(id)!;
const act = (s: string, a: string) => svc(s).actions.find((x) => x.id === a)!;

describe('business and data service files', () => {
  it('ships each service valid and consistent', () => {
    for (const id of ['hubspot', 'stripe', 'shopify', 'zendesk', 'intercom', 'sendgrid', 'calendly', 'typeform', 'rss', 'postgres', 'mysql', 's3']) {
      expect(svc(id), id).toBeDefined();
      expect(problemsOf(svc(id)), id).toEqual([]);
    }
  });

  it('asks before anything that sends, spends, deletes or shares', () => {
    expect(act('stripe', 'refund').risky).toBe('send');
    expect(act('sendgrid', 'send-email').risky).toBe('send');
    expect(act('zendesk', 'add-comment').risky).toBe('send');
    expect(act('intercom', 'reply').risky).toBe('send');
    expect(act('s3', 'put-text-object').risky).toBe('delete');
    expect(act('s3', 'presign-get').risky).toBe('share');
    expect(act('postgres', 'execute').risky).toBe('delete');
    expect(act('postgres', 'query').risky).toBeUndefined();
    expect(act('mysql', 'execute').risky).toBe('delete');
    expect(act('mysql', 'query').risky).toBeUndefined();
    expect(svc('stripe').actions.filter((a) => a.method === 'GET').every((a) => !a.risky)).toBe(true);
  });

  it('keeps Shopify orders and adds the note and product actions', () => {
    expect(svc('shopify').actions.map((a) => a.id)).toEqual(expect.arrayContaining(['list-orders', 'update-order-note', 'list-products', 'cancel-order']));
    const req = buildRequest(svc('shopify').baseUrl, act('shopify', 'update-order-note'), { order_id: 5, note: 'hi' }, { shop: 'x.myshopify.com' });
    expect(req.method).toBe('PUT');
    expect(JSON.parse(req.body!)).toEqual({ order: { id: 5, note: 'hi' } });
  });
});

describe('request mapping for the new formats', () => {
  it('sends Stripe bodies form-encoded with nested keys, dropping what is missing', () => {
    const req = buildRequest(svc('stripe').baseUrl, act('stripe', 'create-customer'), { email: 'a@b.test', metadata: { order: '9', tags: ['x', 'y'] } }, {});
    expect(req.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(req.body).toBe('email=a%40b.test&metadata%5Border%5D=9&metadata%5Btags%5D%5B0%5D=x&metadata%5Btags%5D%5B1%5D=y');
    const refund = buildRequest(svc('stripe').baseUrl, act('stripe', 'refund'), { payment_intent: 'pi_1', amount: 500 }, {});
    expect(refund.body).toBe('payment_intent=pi_1&amount=500');
  });

  it('keeps slashes in a {+key} path value and encodes the rest', () => {
    const req = buildRequest(svc('s3').baseUrl, act('s3', 'get-text-object'), { key: 'a b/c d.txt' }, { endpoint: 'https://s3.test', bucket: 'bk' });
    expect(req.url).toBe('https://s3.test/bk/a%20b/c%20d.txt');
    const put = buildRequest(svc('s3').baseUrl, act('s3', 'put-text-object'), { key: 'k', content: 'line' }, { endpoint: 'https://s3.test', bucket: 'bk' });
    expect(put.body).toBe('line');
    expect(put.headers['content-type']).toMatch(/^text\/plain/);
  });

  it('builds the SendGrid and Intercom bodies from the inputs', () => {
    const mail = buildRequest(svc('sendgrid').baseUrl, act('sendgrid', 'send-email'), { to: 'a@b.test', from: 'me@b.test', subject: 'S', body: 'B' }, {});
    expect(JSON.parse(mail.body!)).toEqual({ personalizations: [{ to: [{ email: 'a@b.test' }] }], from: { email: 'me@b.test' }, subject: 'S', content: [{ type: 'text/plain', value: 'B' }] });
    const reply = buildRequest(svc('intercom').baseUrl, act('intercom', 'reply'), { conversation_id: '77', admin_id: '3', body: 'hi' }, { host: 'api.eu.intercom.io' });
    expect(reply.url).toBe('https://api.eu.intercom.io/conversations/77/reply');
    expect(reply.headers['Intercom-Version']).toBe('2.11');
  });
});

describe('webhook signatures', () => {
  const secret = 'whsec_test_secret';
  const body = '{"id":"evt_1","type":"payment_intent.succeeded"}';
  const verify = svc('stripe').triggers.find((t) => t.kind === 'webhook')!.kind === 'webhook' ? (svc('stripe').triggers[0] as { verify: Parameters<typeof signatureHolds>[0] }).verify : (null as never);
  const sign = (t: number, b = body, key = secret) => createHmac('sha256', key).update(`${t}.${b}`).digest('hex');
  const check = (header: string, now: number, b = body) => signatureHolds(verify, secret, b, (n) => (n === 'stripe-signature' ? header : undefined), now, 300_000);
  const t = 1_800_000_000;

  it('accepts the Stripe t=,v1= scheme, any of several v1 entries, and ignores v0 and debug entries', () => {
    expect(check(`t=${t},v1=${sign(t)}`, t * 1000)).toBe('ok');
    expect(check(`t=${t},v1=${'0'.repeat(64)},v1=${sign(t)},v0=${'1'.repeat(64)},payload=abcd`, t * 1000)).toBe('ok');
    expect(check(`t=${t},v0=${sign(t)}`, t * 1000)).toBe('bad');
  });

  it('refuses a wrong secret, an altered body, a moved timestamp and a missing header', () => {
    expect(check(`t=${t},v1=${sign(t, body, 'other')}`, t * 1000)).toBe('bad');
    expect(check(`t=${t},v1=${sign(t)}`, t * 1000, `${body} `)).toBe('bad');
    expect(check(`t=${t + 1},v1=${sign(t)}`, t * 1000)).toBe('bad');
    expect(check('', t * 1000)).toBe('bad');
    expect(check(`v1=${sign(t)}`, t * 1000)).toBe('bad');
  });

  it('refuses a genuine signature outside the tolerance, on both sides', () => {
    expect(check(`t=${t},v1=${sign(t)}`, t * 1000 + 299_000)).toBe('ok');
    expect(check(`t=${t},v1=${sign(t)}`, t * 1000 + 301_000)).toBe('stale');
    expect(check(`t=${t},v1=${sign(t)}`, t * 1000 - 301_000)).toBe('stale');
  });

  it('uses the same scheme for Calendly and base64 with a prefix for Typeform', () => {
    const cal = svc('calendly').triggers[0] as { verify: Parameters<typeof signatureHolds>[0] };
    expect(cal.verify.scheme).toBe('timestamped-v1');
    expect(signatureHolds(cal.verify, secret, body, () => `t=${t},v1=${sign(t)}`, t * 1000, 300_000)).toBe('ok');
    const tf = svc('typeform').triggers[0] as { verify: Parameters<typeof signatureHolds>[0] };
    const good = `sha256=${createHmac('sha256', secret).update(body).digest('base64')}`;
    expect(signatureHolds(tf.verify, secret, body, () => good, 0, 1)).toBe('ok');
    expect(signatureHolds(tf.verify, secret, body, () => good.replace('sha256=', ''), 0, 1)).toBe('bad');
  });
});

describe('AWS Signature Version 4 against the published examples', () => {
  const docs = { accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 'service', now: new Date('2015-08-30T12:36:00Z') };
  const s3 = { accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1', service: 's3', now: new Date('2013-05-24T00:00:00Z') };

  it('signs the signature-suite get-vanilla request', () => {
    const h = signV4(docs, { method: 'GET', url: 'https://example.amazonaws.com/', headers: {}, body: undefined });
    expect(h.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  });

  it('signs the S3 GET Object example with a Range header', () => {
    const h = signV4(s3, { method: 'GET', url: 'https://examplebucket.s3.amazonaws.com/test.txt', headers: { range: 'bytes=0-9' }, body: undefined });
    expect(h.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
    expect(h.authorization).toContain('Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });

  it('presigns the S3 GET example link', () => {
    const url = new URL(presignV4(s3, { url: 'https://examplebucket.s3.amazonaws.com/test.txt', expiresSeconds: 86_400 }));
    expect(url.searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request');
    expect(url.search).not.toContain(s3.secretKey);
  });
});

describe('XML reading', () => {
  it('reads RSS items as a list, CDATA, entities, and ignores DOCTYPE entity definitions', () => {
    const doc = parseXml(`<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY x "BOOM">]><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T &amp; U</title><item><guid isPermaLink="false">g1</guid><title><![CDATA[<b>One</b>]]></title><dc:creator>Ann</dc:creator></item><item><link>https://x.test/2</link><title>&x;</title></item></channel></rss>`) as { rss: { channel: { title: string; item: { guid?: string; title: string; creator?: string }[] } } };
    expect(doc.rss.channel.title).toBe('T & U');
    expect(doc.rss.channel.item).toHaveLength(2);
    expect(doc.rss.channel.item[0]).toEqual({ guid: 'g1', title: '<b>One</b>', creator: 'Ann' });
    expect(doc.rss.channel.item[1]!.title).toBe('&x;');
  });

  it('keeps Atom link attributes and S3 listings, and refuses non-XML', () => {
    const atom = parseXml('<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>urn:1</id><link href="https://x.test/1" rel="alternate"/></entry></feed>') as { feed: { entry: { id: string; link: { href: string } } } };
    expect(atom.feed.entry.link.href).toBe('https://x.test/1');
    const s3 = parseXml('<ListBucketResult><Contents><Key>a</Key></Contents><Contents><Key>b</Key></Contents></ListBucketResult>') as { ListBucketResult: { Contents: { Key: string }[] } };
    expect(s3.ListBucketResult.Contents.map((c) => c.Key)).toEqual(['a', 'b']);
    expect(() => parseXml('{"json": true}')).toThrow();
  });

  it('is not poisoned by prototype keys', () => {
    const doc = parseXml('<__proto__><polluted>yes</polluted></__proto__>') as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(doc)).toEqual(['__proto__']);
  });
});
