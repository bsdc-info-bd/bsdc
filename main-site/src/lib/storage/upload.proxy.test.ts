import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MediaError,
  planUpload,
  probeUploadCapabilities,
  setUploadCapabilities,
  uploadMedia,
  type UploadCapabilities,
} from './upload';

const getIdToken = vi.fn((_forceRefresh?: boolean) => Promise.resolve('member-id-token'));

vi.mock('@/lib/firebase', () => ({
  getFirebaseAuth: () => ({
    currentUser: { getIdToken: (forceRefresh?: boolean) => getIdToken(forceRefresh) },
  }),
}));

const PROXY = '/api/media/upload';
const IMGBB = 'https://api.imgbb.com/1/upload';

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: XMLHttpRequestBodyInit | null;
}

const sent: Sent[] = [];

let answers: { match: string; status: number; body: unknown; once?: boolean }[] = [];

/** How many upcoming requests should fail at the transport level. */
let transportFailures = 0;

class FakeXMLHttpRequest {
  upload: { onprogress: ((event: ProgressEvent<EventTarget>) => void) | null } = {
    onprogress: null,
  };
  responseType = '';
  response: unknown = null;
  status = 0;
  timeout = 0;
  onabort: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  private record: Sent = { url: '', headers: {}, body: null };

  open(_method: string, url: string) {
    this.record.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.record.headers[name.toLowerCase()] = value;
  }

  send(body: XMLHttpRequestBodyInit | null) {
    this.record.body = body;
    sent.push(this.record);
    if (transportFailures > 0) {
      transportFailures -= 1;
      queueMicrotask(() => this.onerror?.());
      return;
    }
    const answerIndex = answers.findIndex((candidate) => this.record.url.includes(candidate.match));
    const answer = answerIndex >= 0 ? answers[answerIndex] : undefined;
    if (answer?.once && answerIndex >= 0) {
      answers.splice(answerIndex, 1);
    }
    this.status = answer?.status ?? 200;
    this.response = answer?.body ?? null;
    queueMicrotask(() => this.onload?.());
  }

  abort() {
    this.onabort?.();
  }
}

const PROXY_OK = {
  ok: true,
  provider: 'imgbb',
  kind: 'image',
  url: 'https://i.ibb.co/edge/picture.webp',
  thumbUrl: 'https://i.ibb.co/edge/medium.webp',
  deleteToken: '',
  width: 4,
  height: 3,
  bytes: 4,
  mimeType: 'image/webp',
};

const IMGBB_OK = {
  data: {
    url: 'https://i.ibb.co/bundle/picture.png',
    display_url: 'https://i.ibb.co/bundle/picture.png',
    thumb: { url: 'https://i.ibb.co/bundle/thumb.png' },
    width: '4',
    height: '3',
    size: '4',
  },
};

const EDGE_UP: UploadCapabilities = {
  proxy: true,
  proxyImgbb: true,
};

const EDGE_DOWN: UploadCapabilities = {
  proxy: false,
  proxyImgbb: false,
};

function picture(): File {
  return new File([new Uint8Array([0, 1, 2, 255])], 'post.png', { type: 'image/png' });
}

beforeEach(() => {
  sent.length = 0;
  answers = [];
  transportFailures = 0;
  getIdToken.mockClear();
  vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest);
  setUploadCapabilities(EDGE_UP);
});

describe('choosing a transport', () => {
  it('routes every image purpose through the edge to ImgBB when configured', () => {
    for (const purpose of [
      'avatar',
      'cover',
      'project-cover',
      'project-image',
      'post-image',
      'comment-image',
      'product-image',
    ] as const) {
      expect(planUpload(purpose, 'image', EDGE_UP)).toEqual({
        route: 'proxy',
        provider: 'imgbb',
      });
    }
  });

  it('returns null when the edge endpoint or ImgBB key is unavailable', () => {
    expect(planUpload('post-image', 'image', EDGE_DOWN)).toBeNull();
    expect(planUpload('project-cover', 'image', { proxy: true, proxyImgbb: false })).toBeNull();
  });
});

describe('uploading through the edge', () => {
  it('sends the member token and purpose to /api/media/upload without exposing a host key', async () => {
    answers = [{ match: PROXY, status: 200, body: PROXY_OK }];
    const result = await uploadMedia(picture(), { purpose: 'post-image' });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(PROXY);
    expect(sent[0]?.headers['authorization']).toBe('Bearer member-id-token');
    const body = sent[0]?.body as FormData;
    expect(body.get('purpose')).toBe('post-image');
    expect(body.get('file')).toBeInstanceOf(File);
    expect(sent[0]?.url).not.toContain('bundle-imgbb-key');
    expect(result).toMatchObject({ provider: 'imgbb', url: PROXY_OK.url, width: 4, height: 3 });
  });

  it('never contacts api.imgbb.com directly from the browser', async () => {
    answers = [{ match: PROXY, status: 200, body: PROXY_OK }];
    await uploadMedia(picture(), { purpose: 'post-image' });
    expect(sent.some((request) => request.url.includes('api.imgbb.com'))).toBe(false);
  });

  it('refuses an anonymous upload before sending any bytes', async () => {
    getIdToken.mockResolvedValueOnce('');
    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.signInRequired',
    });
    expect(sent).toHaveLength(0);
  });

  it('force-refreshes the Firebase token and retries once when /api/media/upload returns 401', async () => {
    getIdToken
      .mockResolvedValueOnce('stale-member-token')
      .mockResolvedValueOnce('fresh-member-token');
    answers = [
      {
        match: PROXY,
        status: 401,
        body: { ok: false, errorKey: 'media.errors.signInRequired' },
        once: true,
      },
      { match: PROXY, status: 200, body: PROXY_OK },
    ];
    const result = await uploadMedia(picture(), { purpose: 'post-image' });
    expect(result.url).toBe(PROXY_OK.url);
    expect(sent).toHaveLength(2);
    expect(sent[0]?.headers['authorization']).toBe('Bearer stale-member-token');
    expect(sent[1]?.headers['authorization']).toBe('Bearer fresh-member-token');
    expect(getIdToken).toHaveBeenNthCalledWith(1, false);
    expect(getIdToken).toHaveBeenNthCalledWith(2, true);
  });

  it('surfaces signInRequired after a single force-refresh retry if 401 persists', async () => {
    answers = [
      { match: PROXY, status: 401, body: { ok: false, errorKey: 'media.errors.signInRequired' } },
    ];
    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.signInRequired',
    });
    expect(sent).toHaveLength(2);
  });

  it('surfaces the edge error and does not upload the file twice', async () => {
    answers = [
      { match: PROXY, status: 413, body: { ok: false, errorKey: 'media.errors.tooLarge' } },
      { match: IMGBB, status: 200, body: IMGBB_OK },
    ];

    const error = await uploadMedia(picture(), { purpose: 'post-image' }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(MediaError);
    expect((error as MediaError).messageKey).toBe('media.errors.tooLarge');
    expect(sent).toHaveLength(1);
  });

  it('invalidates cached capabilities and refuses when /api/media/upload returns 404', async () => {
    answers = [
      { match: PROXY, status: 404, body: null },
      { match: IMGBB, status: 200, body: IMGBB_OK },
    ];

    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.notConfigured',
    });
    expect(sent.map((request) => request.url)).toEqual([PROXY]);
  });

  it('reports a broken endpoint as a failure, not as an unconfigured one', async () => {
    // A 500 from a function that exists must not tell the member the deployment
    // is unconfigured: the fix for one is "retry", and for the other it is "ask
    // an administrator", and only one of them is true at a time.
    answers = [{ match: PROXY, status: 500, body: null }];
    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.failed',
    });
  });

  it('treats an application shell HTML answer as a missing endpoint, not as a picture', async () => {
    answers = [
      { match: PROXY, status: 200, body: null },
      { match: IMGBB, status: 200, body: IMGBB_OK },
    ];

    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.notConfigured',
    });
    expect(sent.map((request) => request.url)).toEqual([PROXY]);
  });

  it('still asks the endpoint when the pre-flight said no, because the probe is a hint', async () => {
    // This is the reported production bug, in one test. `IMGBB_API_KEY` was set
    // in Cloudflare and `/api/media/upload` worked; the *probe* had failed once
    // (a cold edge, a captive portal, a service worker) and the answer was
    // cached for the life of the tab. Every upload then said "UPLOADS ARE NOT
    // CONFIGURED FOR THIS DEPLOYMENT" without ever asking the endpoint that
    // holds the key. The probe must never be able to veto an upload.
    setUploadCapabilities(EDGE_DOWN);
    answers = [{ match: PROXY, status: 200, body: PROXY_OK }];

    const result = await uploadMedia(picture(), { purpose: 'post-image' });

    expect(result.url).toBe(PROXY_OK.url);
    expect(sent.map((request) => request.url)).toEqual([PROXY]);
  });

  it('believes the endpoint rather than the probe when the endpoint says the key is missing', async () => {
    setUploadCapabilities(EDGE_UP);
    answers = [
      { match: PROXY, status: 503, body: { ok: false, errorKey: 'media.errors.notConfigured' } },
    ];
    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.notConfigured',
    });
  });

  it('retries once when no answer arrived at all', async () => {
    // A dropped connection on a train is not a refusal: one silent retry is
    // worth it, because the browser has already paid for the connection.
    answers = [{ match: PROXY, status: 200, body: PROXY_OK }];
    transportFailures = 1;

    const result = await uploadMedia(picture(), { purpose: 'post-image' });

    expect(result.url).toBe(PROXY_OK.url);
    expect(sent).toHaveLength(2);
  });

  it('never retries a refusal, which would send the same bytes twice', async () => {
    answers = [
      { match: PROXY, status: 413, body: { ok: false, errorKey: 'media.errors.tooLarge' } },
    ];

    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.tooLarge',
    });
    expect(sent).toHaveLength(1);
  });

  it('retries transient HTTP 502 and 429 proxy responses and succeeds when upstream recovers', async () => {
    answers = [
      {
        match: PROXY,
        status: 502,
        body: { ok: false, errorKey: 'media.errors.failed' },
        once: true,
      },
      {
        match: PROXY,
        status: 429,
        body: { ok: false, errorKey: 'media.errors.failed' },
        once: true,
      },
      { match: PROXY, status: 200, body: PROXY_OK },
    ];

    const result = await uploadMedia(picture(), { purpose: 'post-image' });
    expect(result.url).toBe(PROXY_OK.url);
    expect(sent).toHaveLength(3);
  });

  it('rejects non-image files before any network request', async () => {
    const archive = new File([new Uint8Array([1, 2, 3])], 'app.exe', {
      type: 'application/x-msdownload',
    });
    await expect(uploadMedia(archive, { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.unsupported',
    });
    expect(sent).toHaveLength(0);
  });

  it('treats status 0 with no body as failed rather than misconfigured', async () => {
    answers = [{ match: PROXY, status: 0, body: null }];
    await expect(uploadMedia(picture(), { purpose: 'post-image' })).rejects.toMatchObject({
      messageKey: 'media.errors.failed',
    });
  });

  it('parses a stringified JSON response from the upload proxy', async () => {
    answers = [{ match: PROXY, status: 200, body: JSON.stringify(PROXY_OK) }];
    const result = await uploadMedia(picture(), { purpose: 'post-image' });
    expect(result.url).toBe(PROXY_OK.url);
  });
});

describe('asking the deployment what it can do', () => {
  it('reports ImgBB when /api/media/providers is live and configured', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ proxy: true, imgbb: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    await expect(probeUploadCapabilities()).resolves.toEqual({
      proxy: true,
      proxyImgbb: true,
    });
  });

  it('answers "no edge" rather than throwing when the endpoint is absent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('not found', { status: 404 }))),
    );
    const capabilities = await probeUploadCapabilities();
    expect(capabilities).toEqual({ proxy: false, proxyImgbb: false });
  });

  it('answers "no edge" when the endpoint reports proxy: false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ proxy: false, imgbb: false }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    expect((await probeUploadCapabilities()).proxy).toBe(false);
  });

  it('answers "no edge" when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('offline'))),
    );
    expect((await probeUploadCapabilities()).proxy).toBe(false);
  });

  it('never mistakes an edge missing IMGBB_API_KEY for a working upload pipeline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ proxy: true, imgbb: false }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    const capabilities = await probeUploadCapabilities();
    expect(capabilities).toEqual({
      proxy: true,
      proxyImgbb: false,
    });
    expect(planUpload('project-cover', 'image', capabilities)).toBeNull();
    expect(planUpload('post-image', 'image', capabilities)).toBeNull();
  });
});
