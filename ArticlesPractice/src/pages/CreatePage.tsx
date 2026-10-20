import { useState, useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import AppHeader from '../components/AppHeader';

type PageState = 'form' | 'uploading' | 'processing' | 'error';
type InputMode = 'file' | 'url';

const ACCEPTED_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'mp4', 'mov', 'mkv', 'webm'];
const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500 MB

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function CreatePage() {
  const navigate = useNavigate();

  const [pageState, setPageState] = useState<PageState>('form');
  const [inputMode, setInputMode] = useState<InputMode>('file');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ title?: string; file?: string }>({});
  const [errorMessage, setErrorMessage] = useState('');
  const [jobId, setJobId] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadLabel, setUploadLabel] = useState('Uploading...');

  // URL mode state
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [isFetchingInfo, setIsFetchingInfo] = useState(false);
  const [urlMetadata, setUrlMetadata] = useState<{
    title: string;
    duration: number;
    thumbnail: string | null;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollingRef = useRef<ReturnType<typeof setInterval>>();
  const pollingStartRef = useRef<number>(0);

  // Cleanup polling on unmount
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  // Reset state when switching tabs
  const handleModeSwitch = useCallback((mode: InputMode) => {
    setInputMode(mode);
    setErrors({});
    setUrlError('');
    setUrlMetadata(null);
  }, []);

  // Validate file extension
  const isValidFileType = (f: File): boolean => {
    const ext = f.name.split('.').pop()?.toLowerCase() || '';
    return ACCEPTED_EXTENSIONS.includes(ext);
  };

  // Format file size
  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  // Handle file selection
  const handleFileSelect = useCallback((f: File) => {
    setErrors((prev) => ({ ...prev, file: undefined }));

    if (!isValidFileType(f)) {
      setErrors((prev) => ({ ...prev, file: 'Unsupported file format' }));
      return;
    }
    if (f.size > MAX_FILE_SIZE) {
      setErrors((prev) => ({ ...prev, file: 'File size must be under 500 MB' }));
      return;
    }

    setFile(f);
  }, []);

  // Drag & drop handlers
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) handleFileSelect(droppedFile);
  }, [handleFileSelect]);

  // Remove selected file
  const handleRemoveFile = useCallback(() => {
    setFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  // Validate form (file mode)
  const validate = (): boolean => {
    const newErrors: { title?: string; file?: string } = {};

    const trimmedTitle = title.trim();
    if (!trimmedTitle || trimmedTitle.length < 3) {
      newErrors.title = 'Title must be at least 3 characters';
    }

    if (!file) {
      newErrors.file = 'Please select a file';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Start polling for job status
  const startPolling = useCallback((id: string) => {
    pollingStartRef.current = Date.now();

    pollingRef.current = setInterval(async () => {
      // Timeout after 10 minutes
      if (Date.now() - pollingStartRef.current > 10 * 60 * 1000) {
        clearInterval(pollingRef.current);
        setErrorMessage('Processing timed out. Please try again.');
        setPageState('error');
        return;
      }

      try {
        const res = await fetch(`/api/practice/job/${id}`);
        if (!res.ok) throw new Error('Failed to check job status');

        const data = await res.json();

        if (data.status === 'completed' && data.articleId) {
          clearInterval(pollingRef.current);
          navigate(`/practice/${data.articleId}`);
        } else if (data.status === 'failed') {
          clearInterval(pollingRef.current);
          setErrorMessage(data.message || 'Pipeline processing failed');
          setPageState('error');
        }
        // If 'processing', continue polling
      } catch {
        clearInterval(pollingRef.current);
        setErrorMessage('Lost connection to server');
        setPageState('error');
      }
    }, 3000);
  }, [navigate]);

  // Fetch URL metadata
  const handleFetchInfo = useCallback(async () => {
    setUrlError('');
    setUrlMetadata(null);

    if (!urlInput.trim()) {
      setUrlError('Please enter a URL');
      return;
    }
    try {
      new URL(urlInput.trim());
    } catch {
      setUrlError('Invalid URL format');
      return;
    }

    setIsFetchingInfo(true);
    try {
      const res = await fetch(`/api/practice/url-info?url=${encodeURIComponent(urlInput.trim())}`);
      if (!res.ok) {
        const data = await res.json();
        setUrlError(data.error || 'Could not fetch URL info');
        return;
      }
      const data = await res.json();
      setUrlMetadata(data);
      setTitle(data.title);   // auto-fill title field
    } catch {
      setUrlError('Network error. Please try again.');
    } finally {
      setIsFetchingInfo(false);
    }
  }, [urlInput]);

  // Handle form submission
  const handleSubmit = useCallback(async () => {
    if (inputMode === 'file') {
      // ── File upload (existing logic) ──
      if (!validate()) return;

      setUploadLabel('Uploading...');
      setPageState('uploading');

      try {
        const formData = new FormData();
        formData.append('title', title.trim());
        formData.append('file', file!);

        const guestId = localStorage.getItem('app:guestId') || '';
        const res = await fetch('/api/practice/upload', {
          method: 'POST',
          headers: {
            'X-Guest-Id': guestId,
          },
          body: formData,
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Upload failed (${res.status})`);
        }

        const { jobId: id } = await res.json();
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Upload failed');
        setPageState('error');
      }
    } else {
      // ── URL mode ──
      if (!urlMetadata) {
        setUrlError('Please fetch URL info first');
        return;
      }
      if (!title.trim() || title.trim().length < 3) {
        setErrors({ title: 'Title must be at least 3 characters' });
        return;
      }

      setUploadLabel('Downloading...');
      setPageState('uploading');

      try {
        const guestId = localStorage.getItem('app:guestId') || '';
        const res = await fetch('/api/practice/upload-url', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Guest-Id': guestId,
          },
          body: JSON.stringify({ url: urlInput.trim(), title: title.trim() }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || 'Upload failed');
        }
        const { jobId: id } = await res.json();
        setJobId(id);
        setPageState('processing');
        startPolling(id);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Upload failed');
        setPageState('error');
      }
    }
  }, [inputMode, title, file, urlInput, urlMetadata, startPolling]);

  // Reset to form state
  const handleRetry = useCallback(() => {
    setPageState('form');
    setErrorMessage('');
    setJobId('');
  }, []);

  return (
    <div className="min-h-screen bg-[#0a0a1a] text-white">
      {/* Gradient background */}
      <div className="fixed inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-violet-600/8 rounded-full blur-[128px]" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-indigo-600/8 rounded-full blur-[128px]" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-emerald-600/5 rounded-full blur-[200px]" />
      </div>

      <AppHeader title="Tạo bài mới" showBackButton />

      <div className="relative z-10 min-h-[calc(100vh-73px)] flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg">

          {/* ─── Form State ─── */}
          {pageState === 'form' && (
            <div className="animate-fadeIn">
              <div className="text-center mb-8">
                <h1 className="text-3xl font-bold text-white mb-2">Create Practice</h1>
                <p className="text-gray-400 text-sm">
                  Generate a typing practice from any audio or video
                </p>
              </div>

              {/* Tab switcher */}
              <div className="flex flex-wrap gap-1 p-1 bg-white/5 rounded-xl mb-6">
                <button
                  onClick={() => handleModeSwitch('file')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200 ${
                    inputMode === 'file'
                      ? 'bg-violet-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Upload File
                </button>
                <button
                  onClick={() => handleModeSwitch('url')}
                  className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all duration-200 ${
                    inputMode === 'url'
                      ? 'bg-violet-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  From URL
                </button>
              </div>

              <div className="space-y-6">

                {/* ── File Mode ── */}
                {inputMode === 'file' && (
                  <>
                    {/* Title field */}
                    <div>
                      <label htmlFor="title" className="block text-sm font-medium text-gray-300 mb-2">
                        Title
                      </label>
                      <input
                        id="title"
                        type="text"
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          setErrors((prev) => ({ ...prev, title: undefined }));
                        }}
                        placeholder="e.g. CNN 10 — Daily News"
                        className={`w-full px-4 py-3 rounded-xl bg-[#1a1a2e] border text-white placeholder-gray-500
                          focus:outline-none focus:ring-2 focus:ring-violet-500/50 transition-all
                          ${errors.title ? 'border-red-500/50' : 'border-white/10 hover:border-white/20'}`}
                      />
                      {errors.title && (
                        <p className="mt-1.5 text-xs text-red-400">{errors.title}</p>
                      )}
                    </div>

                    {/* File field */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        Source File
                      </label>

                      {!file ? (
                        <div
                          onDragOver={handleDragOver}
                          onDragLeave={handleDragLeave}
                          onDrop={handleDrop}
                          onClick={() => fileInputRef.current?.click()}
                          className={`flex flex-col items-center justify-center px-6 py-10 rounded-xl border-2 border-dashed
                            cursor-pointer transition-all duration-200
                            ${isDragOver
                              ? 'border-violet-500 bg-violet-500/10'
                              : errors.file
                                ? 'border-red-500/50 bg-[#1a1a2e]'
                                : 'border-white/10 bg-[#1a1a2e] hover:border-white/20 hover:bg-[#1a1a2e]/80'
                            }`}
                        >
                          <div className="w-12 h-12 rounded-full bg-violet-500/10 flex items-center justify-center mb-3">
                            <svg className="w-6 h-6 text-violet-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                            </svg>
                          </div>
                          <p className="text-sm text-gray-300 mb-1">
                            Drop file here or <span className="text-violet-400 underline">browse</span>
                          </p>
                          <p className="text-xs text-gray-500">
                            Accepted: {ACCEPTED_EXTENSIONS.join(', ')}
                          </p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            Max size: 500 MB
                          </p>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#1a1a2e] border border-white/10">
                          <div className="w-10 h-10 rounded-lg bg-violet-500/10 flex items-center justify-center flex-shrink-0">
                            <svg className="w-5 h-5 text-violet-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                                d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                            </svg>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-white truncate">{file.name}</p>
                            <p className="text-xs text-gray-500">{formatSize(file.size)}</p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveFile();
                            }}
                            className="w-8 h-8 rounded-lg bg-white/5 hover:bg-red-500/20 flex items-center justify-center
                              text-gray-400 hover:text-red-400 transition-all flex-shrink-0"
                            title="Remove file"
                          >
                            ✕
                          </button>
                        </div>
                      )}

                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleFileSelect(f);
                        }}
                        className="hidden"
                      />

                      {errors.file && (
                        <p className="mt-1.5 text-xs text-red-400">{errors.file}</p>
                      )}
                    </div>
                  </>
                )}

                {/* ── URL Mode ── */}
                {inputMode === 'url' && (
                  <>
                    {/* URL input */}
                    <div>
                      <label className="block text-sm font-medium text-gray-300 mb-2">
                        URL
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="url"
                          value={urlInput}
                          onChange={e => { setUrlInput(e.target.value); setUrlError(''); }}
                          onKeyDown={e => e.key === 'Enter' && handleFetchInfo()}
                          placeholder="https://www.youtube.com/watch?v=... or direct audio URL"
                          className="flex-1 bg-[#1a1a2e] border border-white/10 rounded-xl px-4 py-3
                                     text-white placeholder-gray-500 text-sm
                                     focus:outline-none focus:border-violet-500 focus:ring-1 focus:ring-violet-500
                                     hover:border-white/20 transition-all"
                        />
                        <button
                          onClick={handleFetchInfo}
                          disabled={isFetchingInfo}
                          className="px-4 py-3 bg-white/10 hover:bg-white/15 border border-white/10
                                     rounded-xl text-white text-sm font-medium transition-all duration-200
                                     disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          {isFetchingInfo ? (
                            <span className="flex items-center gap-2">
                              <span className="w-3 h-3 border border-white/40 border-t-white rounded-full animate-spin" />
                              Fetching...
                            </span>
                          ) : 'Fetch Info'}
                        </button>
                      </div>
                      {urlError && <p className="text-red-400 text-xs mt-1.5">{urlError}</p>}
                    </div>

                    {/* URL metadata preview */}
                    {urlMetadata && (
                      <div className="flex gap-3 p-3 bg-white/5 rounded-xl border border-white/10">
                        {urlMetadata.thumbnail && (
                          <img
                            src={urlMetadata.thumbnail}
                            alt="thumbnail"
                            className="w-24 h-16 object-cover rounded-lg flex-shrink-0"
                          />
                        )}
                        <div className="flex flex-col justify-center gap-1 min-w-0">
                          <p className="text-white text-sm font-medium truncate">{urlMetadata.title}</p>
                          {urlMetadata.duration > 0 && (
                            <p className="text-gray-400 text-xs">
                              Duration: {formatDuration(urlMetadata.duration)}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Title field (appears after metadata fetched) */}
                    {urlMetadata && (
                      <div>
                        <label htmlFor="url-title" className="block text-sm font-medium text-gray-300 mb-2">
                          Title
                        </label>
                        <input
                          id="url-title"
                          type="text"
                          value={title}
                          onChange={(e) => {
                            setTitle(e.target.value);
                            setErrors((prev) => ({ ...prev, title: undefined }));
                          }}
                          placeholder="Edit title if needed"
                          className={`w-full px-4 py-3 rounded-xl bg-[#1a1a2e] border text-white placeholder-gray-500
                            focus:outline-none focus:ring-2 focus:ring-violet-500/50 transition-all
                            ${errors.title ? 'border-red-500/50' : 'border-white/10 hover:border-white/20'}`}
                        />
                        {errors.title && (
                          <p className="mt-1.5 text-xs text-red-400">{errors.title}</p>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Submit button — shown for file mode always, for URL mode only after metadata */}
                {(inputMode === 'file' || urlMetadata) && (
                  <button
                    onClick={handleSubmit}
                    className="w-full py-3 px-6 rounded-xl font-semibold text-white
                      bg-gradient-to-r from-violet-600 to-indigo-600
                      hover:from-violet-500 hover:to-indigo-500
                      transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed
                      shadow-lg shadow-violet-500/20 hover:shadow-violet-500/30"
                  >
                    Generate Practice
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ─── Uploading State ─── */}
          {pageState === 'uploading' && (
            <div className="animate-fadeIn text-center">
              <div className="w-12 h-12 border-2 border-violet-500 border-t-transparent rounded-full animate-spin mx-auto mb-6" />
              <h2 className="text-xl font-semibold text-white mb-2">{uploadLabel}</h2>
              {inputMode === 'file' && file && (
                <p className="text-gray-400 text-sm">{file.name}</p>
              )}
              {inputMode === 'url' && (
                <p className="text-gray-400 text-sm truncate max-w-sm mx-auto">{urlInput}</p>
              )}
            </div>
          )}

          {/* ─── Processing State ─── */}
          {pageState === 'processing' && (
            <div className="animate-fadeIn text-center">
              {/* Animated spinner */}
              <div className="relative w-16 h-16 mx-auto mb-6">
                <div className="absolute inset-0 rounded-full border-2 border-violet-500/20" />
                <div className="absolute inset-0 rounded-full border-2 border-violet-500 border-t-transparent animate-spin" />
                <div className="absolute inset-2 rounded-full border-2 border-indigo-500/20" />
                <div className="absolute inset-2 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin"
                  style={{ animationDirection: 'reverse', animationDuration: '1.5s' }} />
              </div>

              <h2 className="text-xl font-semibold text-white mb-3">Generating Practice...</h2>
              <p className="text-gray-400 text-sm leading-relaxed max-w-sm mx-auto">
                Transcribing audio, translating, and building your practice session.
                This may take a minute.
              </p>

              {/* Subtle animated dots */}
              <div className="flex items-center justify-center gap-1.5 mt-6">
                <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '0ms' }} />
                <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '300ms' }} />
                <div className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" style={{ animationDelay: '600ms' }} />
              </div>
            </div>
          )}

          {/* ─── Error State ─── */}
          {pageState === 'error' && (
            <div className="animate-fadeIn text-center">
              <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mx-auto mb-6">
                <svg className="w-6 h-6 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
                </svg>
              </div>

              <h2 className="text-xl font-semibold text-white mb-2">Something went wrong</h2>
              <p className="text-red-400 text-sm mb-6">{errorMessage}</p>

              <button
                onClick={handleRetry}
                className="px-6 py-2.5 rounded-xl font-semibold text-white
                  bg-gradient-to-r from-violet-600 to-indigo-600
                  hover:from-violet-500 hover:to-indigo-500
                  transition-all duration-200"
              >
                Try Again
              </button>
            </div>
          )}

        </div>
      </div>

      {/* Footer */}
      <footer className="relative z-10 border-t border-white/5 py-4">
        <div className="max-w-4xl mx-auto px-6 text-center text-xs text-white/20">
          Articles Practice • Luyện gõ bài viết tiếng Anh
        </div>
      </footer>
    </div>
  );
}
