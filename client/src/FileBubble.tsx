import { formatSize } from "./lib";

export interface FileInfo {
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  file_url: string | null;
}

export function FileBubble({ file, dark }: { file: FileInfo; dark?: boolean }) {
  if (!file.file_name) return null;
  const isImage = (file.file_mime ?? "").startsWith("image/");
  return (
    <div className="mt-1.5">
      {isImage && file.file_url && (
        <img
          src={file.file_url}
          alt={file.file_name}
          className="mb-1.5 max-h-52 w-full rounded-xl object-cover"
          loading="lazy"
        />
      )}
      {file.file_url ? (
        <a
          href={file.file_url}
          target="_blank"
          rel="noreferrer"
          download={file.file_name}
          className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${dark ? "bg-black/20" : "bg-[var(--bg)]"}`}
        >
          <span aria-hidden>{isImage ? "🖼️" : file.file_mime === "application/pdf" ? "📄" : "📎"}</span>
          <span className="min-w-0 flex-1 truncate">{file.file_name}</span>
          <span className="shrink-0 text-xs opacity-70">{formatSize(file.file_size)}</span>
          <span aria-hidden>⬇</span>
        </a>
      ) : (
        <p className="text-sm opacity-80">📎 {file.file_name}</p>
      )}
    </div>
  );
}
