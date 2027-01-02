import { Calendar, CheckSquare, CircleDot, Clock, Gavel, Hash, Link2, List, Text, Type, User } from "lucide-react";

import type { PropertyType } from "@repo/validators/database";

// The small icon beside a property's name (decorative: the type is also in text).
const ICONS: Record<PropertyType, typeof Text> = {
  title: Type,
  text: Text,
  number: Hash,
  select: CircleDot,
  multiSelect: List,
  person: User,
  date: Calendar,
  checkbox: CheckSquare,
  url: Link2,
  decision: Gavel,
  createdTime: Clock,
  lastEditedTime: Clock,
};

export function PropertyIcon({ type, size = 13 }: { type: PropertyType; size?: number }) {
  const Icon = ICONS[type];
  return <Icon size={size} aria-hidden="true" className="shrink-0" />;
}
