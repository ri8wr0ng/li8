import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { api } from "@inkmark/backend/convex/_generated/api";
import type { Id } from "@inkmark/backend/convex/_generated/dataModel";

/**
 * Shows "… moved to Trash" with an Undo button after a delete. Undo puts the item back; with
 * `reopen`, it also opens the restored note or series (its id is new, so the old page is gone).
 */
export function useTrashToast() {
  const restore = useMutation(api.trash.restore);
  const navigate = useNavigate();
  return (trashId: Id<"trash">, what: "Note" | "Series", options?: { reopen?: boolean }) => {
    toast(`${what} moved to Trash`, {
      action: {
        label: "Undo",
        onClick: () =>
          void restore({ id: trashId })
            .then(async (item) => {
              toast(`${what} restored`);
              if (!options?.reopen) return;
              await (item.kind === "note"
                ? navigate({ to: "/notes/$noteId", params: { noteId: item.id } })
                : navigate({ to: "/library/$seriesId", params: { seriesId: item.id } }));
            })
            .catch(() => toast.error("Couldn't restore it. Open Trash to try again.")),
      },
    });
  };
}
