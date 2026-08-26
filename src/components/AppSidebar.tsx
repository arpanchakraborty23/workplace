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
} from "lucide-react";
import { MarkomLogo } from "./MarkomLogo";
import { Link, useLocation } from "react-router-dom";
import { useState, type ComponentType } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";

type NavItem = {
  icon: ComponentType<{ className?: string }>;
  label: string;
  path: string;
  roles?: string[];
};

type NavGroup = {
  label: string;
  items: NavItem[];
  roles?: string[];
};

export const navGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      { icon: Home, label: "Home", path: "/home" },
      { icon: BarChart3, label: "Analytics", path: "/analytics" },
      { icon: CheckSquare, label: "My Tasks", path: "/tasks" },
      { icon: NotebookPen, label: "Worksheet", path: "/logs" },
      { icon: CalendarRange, label: "Calendar", path: "/calendar" },
    ],
  },
  {
    label: "Projects",
    items: [
      { icon: FolderKanban, label: "Projects", path: "/projects" },
      { icon: Building2, label: "Clients", path: "/clients", roles: ["admin", "manager"] },
    ],
  },
  {
    label: "Collaboration",
    items: [
      { icon: MessageSquare, label: "Chat", path: "/chat" },
      { icon: Video, label: "Meetings", path: "/meetings" },
      { icon: FileText, label: "Files", path: "/files" },
    ],
  },
  {
    label: "People",
    roles: ["admin", "manager"],
    items: [
      { icon: Users, label: "Employees", path: "/team" },
      { icon: CalendarCheck, label: "Attendance", path: "/attendance" },
      { icon: CalendarDays, label: "Leave & WFH", path: "/leaves" },
    ],
  },
  {
    label: "System",
    items: [{ icon: Settings, label: "Settings", path: "/settings" }],
  },
];

export const navItems = navGroups.flatMap((g) => g.items);


export function SidebarContent({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const location = useLocation();
  const { profile, roles, signOut } = useAuth();

  const canSee = (needs: string[] | undefined) => !needs || needs.some((r) => roles.includes(r));

  const visibleGroups = navGroups
    .filter((g) => canSee(g.roles))
    .map((g) => ({ ...g, items: g.items.filter((i) => canSee(i.roles)) }))
    .filter((g) => g.items.length > 0);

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
            Markom Workplace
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
      <div className="flex flex-col flex-1 overflow-hidden">
        <SidebarContent />
      </div>
    </aside>
  );
}
