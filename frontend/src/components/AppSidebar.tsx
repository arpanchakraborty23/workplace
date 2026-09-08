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
} from "lucide-react";
import { MarkomLogo } from "./MarkomLogo";
import { Link, useLocation } from "react-router-dom";
import { useMemo, type ComponentType } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import type { PageKey } from "@/lib/permissions";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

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
      { icon: Sparkles, label: "AI Studio", path: "/ai", permission: "home" },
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


export function SidebarContent({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const location = useLocation();
  const { profile, permissions, signOut } = useAuth();

  const visibleGroups = useMemo(() => filterNavGroups(navGroups, permissions), [permissions]);

  const initials = profile?.full_name
    ? profile.full_name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
    : "U";

  return (
    <>
      {/* Workspace header */}
      <div className="flex items-center gap-2 px-3 h-11 border-b border-sidebar-border">
        <MarkomLogo size={20} />
        {!collapsed && (
          <span className="font-bold uppercase tracking-[0.08em] text-[14px] text-sidebar-accent-foreground">
            Workplace
          </span>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-1.5 px-1.5 space-y-2">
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
              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center gap-2 px-2 py-1.5 rounded-none text-[13px] transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>{item.label}</span>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>


      {/* Footer */}
      <div className="border-t border-sidebar-border p-2">
        <div className="flex items-center gap-2 px-1">
          <Avatar className="h-5 w-5">
            <AvatarFallback className="bg-sidebar-primary text-sidebar-primary-foreground text-[9px] leading-none">
              {initials}
            </AvatarFallback>
          </Avatar>
          {!collapsed && (
            <span className="text-[12px] text-sidebar-foreground truncate flex-1">
              {profile?.full_name || "User"}
            </span>
          )}
          {!collapsed && (
            <Button
              variant="ghost"
              size="icon"
              onClick={signOut}
              className="text-sidebar-foreground hover:bg-sidebar-accent h-6 w-6"
            >
              <LogOut className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </>
  );
}

export function AppSidebar() {
  return (
    <aside className="hidden md:flex flex-col self-start sticky top-0 h-[calc(100vh-1.5rem)] w-52 rounded-xl border border-sidebar-border bg-sidebar overflow-hidden">
      <div className="flex flex-col flex-1 min-h-0">
        <SidebarContent />
      </div>
    </aside>
  );
}
