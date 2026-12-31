"use client";

import { Menu, Portal } from "@chakra-ui/react";
import { FilePlus2, LayoutTemplate, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { NewDatabaseMenuItem } from "@/components/database/NewDatabaseMenuItem";
import { Button } from "@/components/ui/Button";
import { floatPanelClasses, menuItemClasses } from "@/components/ui/overlay";
import { TemplateGallery } from "@/components/pages/templates/TemplateGallery";
import { usePageActions } from "@/hooks/usePage";

import { pageError, pageHref } from "./pageUI";

// "New page" (knowledge FRD, FR-1, F1): a blank page at the top level, as a
// child, or under Private, and the other ways to start one (slots below).
// A new page opens with its title focused.
export type NewPageMenuProps = {
  workspaceId: string;
  parentId?: string | null;
  private?: boolean;
  // The button that opens the menu; a default "New page" button otherwise.
  trigger?: ReactNode;
  onCreated?: (pageId: string) => void;
};

export function NewPageMenu({ workspaceId, parentId, private: isPrivate, trigger, onCreated }: NewPageMenuProps) {
  const router = useRouter();
  const { create } = usePageActions();
  const [gallery, setGallery] = useState(false);
  const error = pageError(create.error, "Could not create the page. Please try again.");

  const createBlank = () => {
    if (create.isPending) return;
    create.mutate({ workspaceId, parentId: parentId ?? null, private: Boolean(isPrivate) && !parentId }, {
      onSuccess: ({ id }) => {
        if (onCreated) onCreated(id);
        else router.push(`${pageHref(workspaceId, id)}?focus=title`);
      },
    });
  };

  return <>
    <Menu.Root positioning={{ placement: "bottom-end", strategy: "fixed" }}>
      <Menu.Trigger asChild>
        {trigger ?? <Button variant="primary" size="sm" disabled={create.isPending}><Plus size={15} aria-hidden="true" />{create.isPending ? "Creating..." : "New page"}</Button>}
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner className="z-50">
          <Menu.Content unstyled className={`${floatPanelClasses} min-w-52 p-1`}>
            <Menu.Item value="blank" onSelect={createBlank} unstyled className={`${menuItemClasses} cursor-pointer`}>
              <FilePlus2 size={15} aria-hidden="true" /> Blank page
            </Menu.Item>
            {/* H4 slots (new page menu): knowledge rows replace their own placeholder with one line. */}
            <Menu.Item value="template" onSelect={() => setGallery(true)} unstyled className={`${menuItemClasses} cursor-pointer`}><LayoutTemplate size={15} aria-hidden="true" /> From template…</Menu.Item>
            <NewDatabaseMenuItem workspaceId={workspaceId} parentId={parentId} private={isPrivate} onCreated={onCreated} />
            {/* /H4 slots */}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
    {error ? <p role="alert" className="sr-only">{error}</p> : null}
    {/* The gallery lives outside the menu, which hides its content once closed. */}
    <TemplateGallery workspaceId={workspaceId} open={gallery} onClose={() => setGallery(false)} parentId={parentId} private={isPrivate} />
  </>;
}
