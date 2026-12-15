import { FileText, Image as ImageIcon, File as FileIcon } from "lucide-react";
import { fileKind } from "@/lib/fileFormat";

const STYLES = {
  pdf: "bg-red-50 text-red-700",
  word: "bg-blue-50 text-blue-700",
  image: "bg-emerald-50 text-emerald-700",
  other: "bg-slate-100 text-slate-600",
} as const;

/** Icona colorata per tipo di file: PDF rosso, Word blu, foto verde. */
export default function FileBadge({ mime, name, size = 22, box = "h-11 w-11" }: { mime: string | null | undefined; name: string; size?: number; box?: string }) {
  const kind = fileKind(mime, name);
  const Icon = kind === "image" ? ImageIcon : kind === "other" ? FileIcon : FileText;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-lg ${box} ${STYLES[kind]}`}>
      <Icon size={size} aria-hidden />
    </span>
  );
}
