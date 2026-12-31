"use client";

import { Menu } from "@chakra-ui/react";
import { Table2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { menuItemClasses } from "@/components/ui/overlay";
import { useCreateDatabase } from "@/hooks/useDatabase";

import { databaseError, rowHref } from "./databaseUI";

// "New page → Database" (knowledge FRD, F11 step 1; FR-44): a database with a
// Title property and a Table view, where the menu creates pages (top level,
// inside a page, or under Private). It opens with its title focused. Lives
// inside NewPageMenu's Chakra menu (its slot list).
export function NewDatabaseMenuItem({ workspaceId, parentId, private: isPrivate, onCreated }: {
  workspaceId: string;
  parentId?: string | null;
  private?: boolean;
  onCreated?: (pageId: string) => void;
}) {
  const router = useRouter();
  const create = useCreateDatabase();
  const error = databaseError(create.error, "Could not create the database. Please try again.");
  return <>
    <Menu.Item
      value="database"
      disabled={create.isPending}
      onSelect={() => create.mutate({ workspaceId, parentId: parentId ?? null, private: Boolean(isPrivate) && !parentId }, {
        onSuccess: ({ id }) => {
          if (onCreated) onCreated(id);
          else router.push(`${rowHref(workspaceId, id)}?focus=title`);
        },
      })}
      unstyled
      className={`${menuItemClasses} cursor-pointer data-[disabled]:opacity-50`}
    >
      <Table2 size={15} aria-hidden="true" /> Database
    </Menu.Item>
    {error ? <p role="alert" className="sr-only">{error}</p> : null}
  </>;
}
