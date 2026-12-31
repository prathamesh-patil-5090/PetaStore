import { Suspense } from "react";

import { ShareAlbumViewer } from "@/components/share-album-viewer";

async function ShareAlbumPageInner({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <ShareAlbumViewer token={token} />;
}

export default function ShareAlbumPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-canvas px-lg py-xl text-text-muted">
          Loading shared album…
        </div>
      }
    >
      <ShareAlbumPageInner params={params} />
    </Suspense>
  );
}
