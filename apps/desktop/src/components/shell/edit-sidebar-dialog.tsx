/**
 * Edit sidebar…: which of the sidebar's pages are rows and which wait under
 * More. A switch per page that can be hidden; Playlists is always a row. A
 * change applies at once (lib/sidebar-hidden.ts saves it to the profile), so
 * there is nothing to confirm and the dialog has no buttons.
 */
import { ListVideo } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GroupedList, GroupRow } from "@/components/ui/group";
import { Switch } from "@/components/ui/switch";
import { saveSidebarHidden } from "@/lib/sidebar-hidden";
import type { GoPage, HideablePage } from "@scoutable/shared/lib/menu-shortcuts";

export interface SidebarPageLook {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export function EditSidebarDialog({
  open,
  onOpenChange,
  pages,
  hidden,
  look,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The pages this space offers that can be hidden, in the sidebar's order. */
  pages: readonly HideablePage[];
  hidden: readonly HideablePage[];
  look: (page: GoPage) => SidebarPageLook;
}) {
  const toggle = (page: HideablePage, shown: boolean) => {
    const next = shown ? hidden.filter((p) => p !== page) : [...hidden, page];
    void saveSidebarHidden(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Sidebar</DialogTitle>
          <DialogDescription>Pages you turn off stay under More, with the same shortcuts.</DialogDescription>
        </DialogHeader>
        <GroupedList>
          <GroupRow label="Playlists" leading={<ListVideo />} trailing="Always shown" />
          {pages.map((page) => {
            const { label, icon: Icon } = look(page);
            const shown = !hidden.includes(page);
            return (
              <GroupRow
                key={page}
                label={label}
                leading={<Icon />}
                trailing={
                  <Switch
                    aria-label={`Show ${label} in the sidebar`}
                    checked={shown}
                    onCheckedChange={(next) => toggle(page, next)}
                  />
                }
              />
            );
          })}
        </GroupedList>
      </DialogContent>
    </Dialog>
  );
}
