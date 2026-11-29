import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { BookOpen, FileText, RotateCcw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, PageHeader } from "#/components/page";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "#/components/ui/alert-dialog";
import { Button } from "#/components/ui/button";
import { Skeleton } from "#/components/ui/skeleton";
import { pageTitle } from "#/lib/seo";
import { relativeTime } from "#/lib/time";
import { api } from "@inkmark/backend/convex/_generated/api";
import type { Id } from "@inkmark/backend/convex/_generated/dataModel";

export const Route = createFileRoute("/_app/trash")({
  head: () => ({ meta: [{ title: pageTitle("Trash") }] }),
  component: TrashPage,
});

const DAY_MS = 86400000;

function TrashPage() {
  const navigate = useNavigate();
  const items = useQuery(api.trash.list);
  const restore = useMutation(api.trash.restore);
  const remove = useMutation(api.trash.remove);
  const empty = useMutation(api.trash.empty);
  const [emptying, setEmptying] = useState(false);
  const [now] = useState(() => Date.now());

  async function handleRestore(id: Id<"trash">) {
    try {
      const restored = await restore({ id });
      toast(`${restored.kind === "note" ? "Note" : "Series"} restored`, {
        action: {
          label: "Open",
          onClick: () =>
            void navigate(
              restored.kind === "note"
                ? { to: "/notes/$noteId", params: { noteId: restored.id } }
                : { to: "/library/$seriesId", params: { seriesId: restored.id } },
            ),
        },
      });
    } catch {
      toast.error("Couldn't restore it. Try again.");
    }
  }

  async function handleRemove(id: Id<"trash">) {
    try {
      await remove({ id });
      toast("Deleted forever");
    } catch {
      toast.error("Something went wrong");
    }
  }

  async function handleEmpty() {
    setEmptying(true);
    try {
      while ((await empty({})) >= 200) {
        // Loop until fewer than one batch (200) remain.
      }
      toast("Trash emptied");
    } catch {
      toast.error("Something went wrong");
    } finally {
      setEmptying(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
      <PageHeader
        title="Trash"
        meta="Items are deleted forever 30 days after you move them here."
        actions={
          items && items.length > 0 ? (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-lg text-destructive hover:text-destructive"
                  disabled={emptying}
                >
                  Empty Trash
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Empty Trash?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Everything in Trash will be deleted forever. This can&apos;t be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => void handleEmpty()}
                  >
                    Empty Trash
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : undefined
        }
      />

      {items === undefined ? (
        <div className="mt-8 space-y-2">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
        </div>
      ) : items.length === 0 ? (
        <div className="mt-8">
          <EmptyState icon={<Trash2 />} title="Trash is empty">
            Deleted notes and series stay here for 30 days.
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-8 divide-y rounded-xl border bg-card">
          {items.map((item) => {
            const daysLeft = Math.max(0, Math.ceil((item.expiresAt - now) / DAY_MS));
            const Icon = item.kind === "note" ? FileText : BookOpen;
            return (
              <li key={item._id} className="flex items-center gap-3 px-4 py-3">
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">
                    Deleted {relativeTime(item.deletedAt)} · {daysLeft}{" "}
                    {daysLeft === 1 ? "day" : "days"} left
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-lg"
                  onClick={() => void handleRestore(item._id)}
                >
                  <RotateCcw /> Restore
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-lg text-muted-foreground hover:text-destructive"
                  aria-label="Delete forever"
                  title="Delete forever"
                  onClick={() => void handleRemove(item._id)}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
