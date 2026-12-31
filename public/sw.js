const SYNC_TAG = "petastore-upload";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

async function notifyClients() {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  for (const client of clients) {
    client.postMessage({ type: "petastore-upload-sync", tag: SYNC_TAG });
  }
}

const STREAM_OPEN_SLICE_BYTES = 2 * 1024 * 1024;

function parseRange(header, size) {
  if (!header) {
    return { start: 0, end: Math.max(0, size - 1), partial: false, openEnded: true };
  }
  const match = /bytes=(\d*)-(\d*)/.exec(header);
  if (!match) {
    return { start: 0, end: Math.max(0, size - 1), partial: false, openEnded: true };
  }

  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : size - 1;
  const openEnded = Boolean(match[1]) && !match[2];
  if (!match[1] && match[2]) {
    const suffix = Number(match[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  }

  return {
    start: Number.isFinite(start) ? start : 0,
    end: Number.isFinite(end) ? end : size - 1,
    partial: true,
    openEnded: openEnded || !header,
  };
}

async function resolveClient(event) {
  if (event.clientId) {
    const client = await self.clients.get(event.clientId);
    if (client) {
      return client;
    }
  }
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  return windows[0] ?? null;
}

async function requestRange(client, mediaId, start, end) {
  const channel = new MessageChannel();
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Stream timed out.")), 120000);
    channel.port1.onmessage = (message) => {
      clearTimeout(timer);
      resolve(message.data);
    };
    client.postMessage(
      {
        type: "petastore-stream-range",
        requestId: `${mediaId}:${start}:${end}:${Date.now()}`,
        mediaId,
        start,
        end,
      },
      [channel.port2],
    );
  });
  return response;
}

function mediaIdFromPath(pathname) {
  if (pathname.startsWith("/sw-stream/")) {
    return decodeURIComponent(pathname.replace(/^\/sw-stream\//, ""));
  }
  if (pathname.startsWith("/stream/")) {
    return decodeURIComponent(pathname.replace(/^\/stream\//, ""));
  }
  return "";
}

async function handleStream(event) {
  try {
    return await handleStreamRequest(event);
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Stream failed.", {
      status: 502,
    });
  }
}

async function handleStreamRequest(event) {
  const url = new URL(event.request.url);
  const mediaId = mediaIdFromPath(url.pathname);
  if (!mediaId) {
    return new Response("Missing media id.", { status: 400 });
  }

  const client = await resolveClient(event);
  if (!client) {
    return new Response("Open PetaStore to stream vault media.", { status: 503 });
  }

  const probe = await requestRange(client, mediaId, 0, 1);
  if (!probe?.ok) {
    return new Response(probe?.error ?? "Unable to stream media.", { status: 502 });
  }

  const size = probe.sizeBytes ?? 0;
  const rangeHeader = event.request.headers.get("range");
  const range = parseRange(rangeHeader, size);
  const isSwStream = url.pathname.startsWith("/sw-stream/");
  let start = Math.max(0, Math.min(range.start, Math.max(0, size - 1)));
  let end = Math.max(start, Math.min(range.end, Math.max(0, size - 1)));

  // Video players often send Range: bytes=0- (or omit Range). Returning the
  // whole plaintext file would stall playback, so /sw-stream answers with a
  // short 206 slice and lets the media element request the next bytes.
  if (isSwStream && (range.openEnded || !rangeHeader)) {
    end = Math.min(end, start + STREAM_OPEN_SLICE_BYTES - 1, Math.max(0, size - 1));
  }

  const payload =
    start === 0 && end === 0 && size <= 1
      ? probe
      : await requestRange(client, mediaId, start, end + 1);

  if (!payload?.ok) {
    return new Response(payload?.error ?? "Unable to stream media.", { status: 502 });
  }

  const bytes = new Uint8Array(payload.buffer);
  const mimeType = payload.mimeType || "video/mp4";
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Content-Type": mimeType,
    "Content-Length": String(bytes.byteLength),
    "Cache-Control": "no-store",
    "Content-Range": `bytes ${start}-${end}/${size}`,
  });

  if (isSwStream || range.partial || rangeHeader) {
    return new Response(bytes, { status: 206, headers });
  }

  headers.delete("Content-Range");
  return new Response(bytes, { status: 200, headers });
}

self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(notifyClients());
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "petastore-register-sync") {
    event.waitUntil(notifyClients());
  }
  if (event.data?.type === "petastore-claim") {
    event.waitUntil(self.clients.claim());
  }
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/sw-stream/") || url.pathname.startsWith("/stream/"))
  ) {
    event.respondWith(handleStream(event));
  }
});
