import {
  ShieldCheck,
  Bell,
  Building2,
  ChevronDown,
  House,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Users,
  X,
  type LucideIcon,
  Bookmark,
  Inbox,
  KeyRound,
  LayoutGrid,
  Scale,
  Settings,
  SunMoon,
  UserRound,
  Clock3,
  ListChecks,
  FolderKanban,
  RefreshCcw,
  CircleHelp,
  ListTodo,
  SquareCheckBig,
  Zap,
  Ellipsis,
  UsersRound,
  Sparkles,
} from "lucide-react";

export type AppIconName =
  | "home"
  | "workspaces"
  | "discussions"
  | "decisions"
  | "members"
  | "plus"
  | "bell"
  | "menu"
  | "close"
  | "panel"
  | "panel-open"
  | "chevron"
  | "logout"
  | "search"
  | "saved"
  | "inbox"
  | "settings"
  | "account"
  | "appearance"
  | "overview"
  | "security"
  | "clock"
  // Knowledge (H4 FR-69): My action items.
  | "check"
  // Work (H5 row 5): Projects.
  | "projects"
  // Work (H5 FR-45): Cycles.
  | "cycles"
  // Work (H5 FR-57): Why is this here?
  | "why"
  // Work (H5 FR-5, FR-8): Tasks and My tasks.
  | "tasks"
  | "my-tasks"
  // Work (H5 row 9): Automations.
  | "automations"
  // Intelligence (H6 FR-25): Ask.
  | "ask"
  // Enterprise (H7 row 6): API tokens.
  | "api"
  // The side menu: More, and Teams beside Members.
  | "more"
  | "teams";

const icons: Record<AppIconName, LucideIcon> = {
  home: House,
  workspaces: Building2,
  discussions: MessageSquare,
  decisions: Scale,
  members: Users,
  plus: Plus,
  bell: Bell,
  menu: Menu,
  close: X,
  panel: PanelLeftClose,
  "panel-open": PanelLeftOpen,
  chevron: ChevronDown,
  logout: LogOut,
  search: Search,
  saved: Bookmark,
  inbox: Inbox,
  settings: Settings,
  account: UserRound,
  appearance: SunMoon,
  overview: LayoutGrid,
  security: ShieldCheck,
  clock: Clock3,
  check: ListChecks,
  projects: FolderKanban,
  cycles: RefreshCcw,
  why: CircleHelp,
  tasks: SquareCheckBig,
  "my-tasks": ListTodo,
  automations: Zap,
  ask: Sparkles,
  api: KeyRound,
  more: Ellipsis,
  teams: UsersRound,
};

export function AppIcon({ name, className = "size-4" }: { name: AppIconName; className?: string }) {
  const Icon = icons[name];
  return <Icon aria-hidden="true" className={className} strokeWidth={1.7} />;
}
