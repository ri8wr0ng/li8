import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { NoteViewer } from "#/components/note-editor";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { Skeleton } from "#/components/ui/skeleton";
import { fullDate, relativeTime } from "#/lib/time";
import { cn } from "#/lib/utils";
import { api } from "@inkmark/backend/convex/_generated/api";
import type { Id } from "@inkmark/backend/convex/_generated/dataModel";

export function VersionHistoryDialog({
  noteId,
  open,
  onOpenChange,
  canRestore,
  beforeRestore,
}: {
  noteId: Id<"notes">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** False for view-only shares. */
  canRestore: boolean;
  /** The page's autosave flush, run before a restore overwrites the note. */
  beforeRestore?: () => Promise<void>;
}) {
  const versions = useQuery(api.noteVersions.list, open ? { noteId } : "skip");
  const [pickedId, setPickedId] = useState<Id<"noteVersions"> | null>(null);
  const [restoring, setRestoring] = useState(false);
  // Default to the newest version until one is picked; clearing on close resets it.
  const selectedId = open ? (pickedId ?? versions?.[0]?._id ?? null) : null;
  const version = useQuery(api.noteVersions.get, selectedId ? { id: selectedId } : "skip");
  const restore = useMutation(api.noteVersions.restore);

  function handleOpenChange(next: boolean) {
    if (!next) setPickedId(null);
    onOpenChange(next);
  }

  async function handleRestore() {
    if (!selectedId) return;
    setRestoring(true);
    try {
      await beforeRestore?.();
      await restore({ id: selectedId });
      toast("Version restored. The text it replaced was saved as a version.");
      handleOpenChange(false);
    } catch {
      toast.error("Couldn't restore. Try again.");
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex h-[min(80vh,640px)] max-w-3xl flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            Earlier versions are saved as you edit, at most every 10 minutes.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <ul className="max-h-48 shrink-0 overflow-y-auto border-b p-2 sm:max-h-none sm:w-64 sm:border-r sm:border-b-0">
            {versions === undefined ? (
              Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="mb-1 h-12 rounded-lg" />
              ))
            ) : versions.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No earlier versions yet. They appear after you edit this note.
              </p>
            ) : (
              versions.map((v) => (
                <li key={v._id}>
                  <button
                    type="button"
                    className={cn(
                      "w-full rounded-lg px-3 py-2 text-left transition-colors hover:bg-accent",
                      selectedId === v._id && "bg-accent",
                    )}
                    onClick={() => setPickedId(v._id)}
                  >
                    <span className="block text-sm font-medium" title={fullDate(v.at)}>
                      {relativeTime(v.at)}
                    </span>
                    <span className="line-clamp-1 text-xs text-muted-foreground">
                      {v.title || v.preview || "Empty"}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {versions?.length === 0 ? null : version === undefined ? (
              <>
                <Skeleton className="h-6 w-1/2" />
                <Skeleton className="mt-4 h-40" />
              </>
            ) : version === null ? (
              <p className="text-sm text-muted-foreground">This version is no longer available.</p>
            ) : (
              <>
                <h2 className="font-display text-2xl font-semibold tracking-[-0.01em]">
                  {version.title || "Untitled"}
                </h2>
                {version.tags.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {version.tags.map((t) => `#${t}`).join(" ")}
                  </p>
                )}
                <NoteViewer markdown={version.body} className="mt-5" />
              </>
            )}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t px-5 py-3">
          <Button variant="ghost" className="rounded-xl" onClick={() => handleOpenChange(false)}>
            Close
          </Button>
          {canRestore && (
            <Button
              className="rounded-xl"
              disabled={!selectedId || restoring}
              onClick={handleRestore}
            >
              Restore this version
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
