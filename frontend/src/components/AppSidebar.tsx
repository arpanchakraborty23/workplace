import {
  BarChart3,
  Settings,
  LogOut,
  Home,
  CheckSquare,
  FolderKanban,
  Building2,
  MessageSquare,
  Users,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  NotebookPen,
  FileText,
  Video,
  Sparkles,
  TrendingUp,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { MarkomLogo } from "./MarkomLogo";
import { Link, useLocation } from "react-router-dom";
import { useMemo, type ComponentType } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useChatUnread } from "@/hooks/use-chat-unread";
import type { PageKey } from "@/lib/permissions";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

type NavItem = {
  icon: ComponentType<{ className?: string }>;
  label: string;
  path: string;
  permission: PageKey;
};

type NavGroup = {
  label: string;
  items: NavItem[];
};

export const navGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { icon: Home, label: "Home", path: "/home", permission: "home" },
      { icon: Sparkles, label: "AI Studio", path: "/ai", permission: "ai_studio" },
      { icon: BarChart3, label: "Analytics", path: "/analytics", permission: "analytics" },
      { icon: CheckSquare, label: "My Tasks", path: "/tasks", permission: "tasks" },
      { icon: NotebookPen, label: "Worksheet", path: "/logs", permission: "worksheet" },
      { icon: CalendarRange, label: "Calendar", path: "/calendar", permission: "calendar" },
    ],
  },
  {
    label: "Projects",
    items: [
      { icon: FolderKanban, label: "Projects", path: "/projects", permission: "projects" },
      { icon: Building2, label: "Clients", path: "/clients", permission: "clients" },
    ],
  },
  {
    label: "Collaboration",
    items: [
      { icon: MessageSquare, label: "Chat", path: "/chat", permission: "chat" },
      { icon: Video, label: "Meetings", path: "/meetings", permission: "meetings" },
      { icon: FileText, label: "Files", path: "/files", permission: "files" },
    ],
  },
  {
    label: "People",
    items: [
      { icon: Users, label: "Employees", path: "/team", permission: "team" },
      { icon: TrendingUp, label: "Performance", path: "/performance", permission: "performance" },
      { icon: CalendarCheck, label: "Attendance", path: "/attendance", permission: "attendance" },
      { icon: CalendarDays, label: "Leave & WFH", path: "/leaves", permission: "leaves" },
    ],
  },
  {
    label: "System",
    items: [{ icon: Settings, label: "Settings", path: "/settings", permission: "settings" }],
  },
];

export const navItems = navGroups.flatMap((g) => g.items);

/** Whether a nav item should be visible given the current permission map. */
export function canSeeItem(item: Pick<NavItem, "permission">, permissions: Record<string, boolean>): boolean {
  return permissions[item.permission] !== false;
}

export function filterNavGroups(groups: NavGroup[], permissions: Record<string, boolean>): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => canSeeItem(i, permissions)) }))
    .filter((g) => g.items.length > 0);
}


export function SidebarContent({ collapsed = false, onNavigate, onToggle }: { collapsed?: boolean; onNavigate?: () => void; onToggle?: () => void }) {
  const location = useLocation();
  const { profile, permissions, signOut } = useAuth();
  const { totalUnread } = useChatUnread();

  const visibleGroups = useMemo(() => filterNavGroups(navGroups, permissions), [permissions]);

  const initials = profile?.full_name
    ? profile.full_name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
    : "U";

  return (
    <>
      {/* Workspace header */}
      <div className={cn("flex items-center h-11 border-b border-sidebar-border shrink-0 px-2", collapsed ? "justify-between" : "gap-0")}>
        <MarkomLogo size={20} />
        {!collapsed && (
          <span className="font-bold uppercase tracking-[0.08em] text-[14px] text-sidebar-accent-foreground flex-1 ml-1">
            Workplace
          </span>
        )}
        <button
          onClick={onToggle}
          className={cn(
            "p-0.5 rounded text-sidebar-foreground/40 hover:text-sidebar-foreground hover:bg-sidebar-accent transition-opacity",
            collapsed ? "opacity-60 hover:opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
          )}
          aria-label={collapsed ? "Expand sidebar" : "Collapse to icons"}
          title={collapsed ? "Expand sidebar" : "Collapse"}
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
      </div>

      {/* Nav */}
      <TooltipProvider delayDuration={0}>
        <nav className={cn("flex-1 overflow-y-auto py-1.5 space-y-2", collapsed ? "px-1" : "px-1.5")}>
          {visibleGroups.map((group) => (
            <div key={group.label} className="space-y-px">
              {!collapsed && (
                <div className="px-2 pt-1 pb-0.5 text-[10px] uppercase tracking-wide text-sidebar-foreground/50">
                  {group.label}
                </div>
              )}
              {group.items.map((item) => {
                const isActive =
                  location.pathname === item.path ||
                  (item.path !== "/" && location.pathname.startsWith(item.path));
                const link = (
                  <Link
                    key={item.path}
                    to={item.path}
                    onClick={onNavigate}
                    className={cn(
                      "relative flex items-center rounded-none text-[13px] transition-colors",
                      collapsed ? "justify-center px-1 py-2" : "gap-2 px-2 py-1.5",
                      isActive
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="flex-1 text-left">{item.label}</span>}
                    {!collapsed && item.path === "/chat" && totalUnread > 0 && (
                      <span
                        className="min-w-[16px] h-4 px-1 grid place-items-center rounded-full bg-primary text-primary-foreground text-[10px] font-semibold leading-none"
                        title={`${totalUnread} unread message${totalUnread === 1 ? "" : "s"}`}
                      >
                        {totalUnread > 99 ? "99+" : totalUnread}
                      </span>
                    )}
                    {collapsed && item.path === "/chat" && totalUnread > 0 && (
                      <span
                        className="absolute -top-0.5 right-0.5 min-w-[14px] h-[14px] px-0.5 grid place-items-center rounded-full bg-primary text-primary-foreground text-[9px] font-semibold leading-none"
                        aria-label={`${totalUnread} unread messages`}
                      >
                        {totalUnread > 99 ? "99+" : totalUnread}
                      </span>
                    )}
                  </Link>
                );
                if (!collapsed) return link;
                return (
                  <Tooltip key={item.path}>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    <TooltipContent side="right" className="text-[12px]">
                      {item.label}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          ))}
        </nav>
      </TooltipProvider>

      {/* Footer */}
      <div className="border-t border-sidebar-border p-2">
        {collapsed ? (
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex justify-center">
                  <Avatar className="h-7 w-7 cursor-pointer">
                    <AvatarFallback className="bg-sidebar-primary text-sidebar-primary-foreground text-[9px] leading-none">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </div>
              </TooltipTrigger>
              <TooltipContent side="right" className="text-[12px]">
                <div>{profile?.full_name || "User"}</div>
                <div className="text-[11px] opacity-70">{profile?.full_name ? "" : ""}</div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          <div className="flex items-center gap-2 px-1">
            <Avatar className="h-5 w-5">
              <AvatarFallback className="bg-sidebar-primary text-sidebar-primary-foreground text-[9px] leading-none">
                {initials}
              </AvatarFallback>
            </Avatar>
            <span className="text-[12px] text-sidebar-foreground truncate flex-1">
              {profile?.full_name || "User"}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={signOut}
              className="text-sidebar-foreground hover:bg-sidebar-accent h-6 w-6"
            >
              <LogOut className="h-3 w-3" />
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

export function AppSidebar({ collapsed = false, onToggle }: { collapsed?: boolean; onToggle?: () => void }) {
  return (
    <aside
      className={cn(
        "hidden md:flex flex-col self-start sticky top-0 h-[calc(100vh-1.5rem)] rounded-xl border border-sidebar-border bg-sidebar overflow-hidden transition-all duration-200 group",
        collapsed ? "w-16" : "w-52"
      )}
    >
      <div className="flex flex-col flex-1 min-h-0">
        <SidebarContent collapsed={collapsed} onToggle={onToggle} />
      </div>
    </aside>
  );
}
