'use client';

import React, { useRef, useState } from 'react';
import { RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import type { MediaAssetMetadata, StorageProviderKey } from '@/types/launchpad';

interface Props {
  tokenName: string;
  tokenSymbol: string;
  description: string;
  decimals: number;
  totalSupply: string;
  externalUrl: string;
  twitterHandle?: string;
  onUploaded: (media: MediaAssetMetadata) => void;
  onRemoved: () => void;
  uploadedMedia: MediaAssetMetadata | null;
}

const PROVIDER_SAVED_LABEL: Record<StorageProviderKey, string> = {
  cloudinary: 'saved to Cloudinary',
  pinata: 'saved to Pinata IPFS',
  supabase: 'saved to Supabase Storage',
  local_demo: 'saved locally (DEMO)',
};

export function ImageUploader({
  tokenName,
  tokenSymbol,
  description,
  decimals,
  totalSupply,
  externalUrl,
  twitterHandle,
  onUploaded,
  onRemoved,
  uploadedMedia,
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [localPreview, setLocalPreview] = useState<string | null>(null);

  function startUpload(file: File) {
    setError(null);
    setLastFile(file);

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.svg') || lower.endsWith('.html') || lower.endsWith('.htm')) {
      setError('SVG and HTML files are blocked for security. Please choose PNG, JPEG, WebP, or GIF.');
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setLocalPreview(previewUrl);
    setUploading(true);
    setProgress(8);

    const form = new FormData();
    form.append('file', file);
    form.append('tokenName', tokenName || 'Untitled Token');
    form.append('tokenSymbol', tokenSymbol || 'TKN');
    form.append('description', description || '');
    form.append('decimals', String(decimals));
    form.append('totalSupply', totalSupply || '1000000');
    form.append('externalUrl', externalUrl || '');
    if (twitterHandle && twitterHandle.trim()) {
      form.append('twitterHandle', twitterHandle.trim());
    }

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open('POST', '/api/media/upload');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        setProgress(Math.max(10, Math.round((evt.loaded / evt.total) * 90)));
      }
    };

    xhr.onload = () => {
      setUploading(false);
      xhrRef.current = null;
      try {
        const res = JSON.parse(xhr.responseText) as { media?: MediaAssetMetadata; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && res.media) {
          setProgress(100);
          onUploaded(res.media);
        } else {
          setError(res.error || 'Upload rejected by server validation.');
          setProgress(0);
        }
      } catch {
        setError('Unexpected response from upload server.');
        setProgress(0);
      }
    };

    xhr.onerror = () => {
      setUploading(false);
      xhrRef.current = null;
      setError('Network error while uploading image. Click Retry to try again.');
    };

    xhr.onabort = () => {
      setUploading(false);
      xhrRef.current = null;
      setProgress(0);
      setError('Upload canceled.');
    };

    xhr.send(form);
  }

  function handleCancel() {
    xhrRef.current?.abort();
  }

  function handleRemove() {
    xhrRef.current?.abort();
    setLocalPreview(null);
    setLastFile(null);
    setProgress(0);
    setError(null);
    onRemoved();
  }

  const savedLabel = uploadedMedia ? PROVIDER_SAVED_LABEL[uploadedMedia.provider] || 'saved' : '';

  return (
    <div className="space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files[0];
          if (file) startUpload(file);
        }}
        className={`rounded-xl border-2 border-dashed p-5 text-center transition ${
          dragging ? 'border-accent-600 bg-accent-50' : 'border-graphite-100 bg-canvas'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) startUpload(f);
            e.target.value = '';
          }}
        />

        {uploadedMedia || localPreview ? (
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:text-left">
            <img
              src={uploadedMedia?.imageUrl || localPreview || ''}
              alt="Token preview"
              className="h-20 w-20 rounded-xl border border-graphite-100 object-cover"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-xs font-semibold text-graphite-900">
                {uploadedMedia ? `${uploadedMedia.imageFilename} ${savedLabel}` : 'Uploading image…'}
              </div>
              {uploadedMedia && (
                <div className="text-[11px] text-graphite-500">
                  {uploadedMedia.width}×{uploadedMedia.height}px · {(uploadedMedia.bytes / 1024).toFixed(1)} KB ·{' '}
                  {uploadedMedia.mimeType}
                </div>
              )}
              {uploadedMedia && (
                <div className="text-[11px] text-accent-600">
                  Metadata JSON persisted:{' '}
                  <a href={uploadedMedia.metadataUrl} target="_blank" rel="noreferrer" className="underline">
                    {uploadedMedia.metadataFilename}
                  </a>
                </div>
              )}
              {uploadedMedia?.metadataNote && (
                <div className="text-[10px] text-graphite-500">{uploadedMedia.metadataNote}</div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="rounded-md border border-graphite-100 bg-surface px-2.5 py-1 text-xs font-medium text-graphite-700 hover:bg-canvas"
                >
                  Replace Image
                </button>
                <button
                  type="button"
                  onClick={handleRemove}
                  className="inline-flex items-center gap-1 rounded-md border border-graphite-100 bg-surface px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Remove
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2 py-2">
            <UploadCloud className="mx-auto h-7 w-7 text-accent-600" />
            <div className="text-xs font-medium text-graphite-900">
              Drag and drop a token image, or click to choose a file
            </div>
            <div className="text-[11px] text-graphite-500">
              PNG, JPEG, WebP, or GIF · 64×64 to 4096×4096 px · Max 2 MB (SVG and HTML blocked)
            </div>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-1 rounded-lg bg-accent-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-accent-500"
            >
              Choose Image File
            </button>
          </div>
        )}
      </div>

      {uploading && (
        <div className="space-y-1.5 rounded-lg border border-graphite-100 bg-surface p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-graphite-700">Uploading & verifying image…</span>
            <span className="font-mono text-graphite-500">{progress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-graphite-100">
            <div className="h-full bg-accent-600 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <button type="button" onClick={handleCancel} className="text-[11px] font-medium text-graphite-500 hover:underline">
            Cancel upload
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span>{error}</span>
          {lastFile && (
            <button
              type="button"
              onClick={() => startUpload(lastFile)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 font-medium text-red-700"
            >
              <RefreshCw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}
