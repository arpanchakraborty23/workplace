import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { navGroups, navItems, filterNavGroups } from "./AppSidebar";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbSeparator,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { Search, Video, Bell, LogOut, X } from "lucide-react";
import { apiList, apiUpdate, buildQuery } from "@/lib/api";
import { useNotificationSound } from "@/hooks/use-notification-sound";

function useBreadcrumbs() {
  const location = useLocation();
  const path = location.pathname;
  const item = navItems.find((i) => path === i.path || (i.path !== "/" && path.startsWith(i.path)));
  const group = navGroups.find((g) => g.items.some((i) => i.path === item?.path));
  const fallback = path.startsWith("/projects") ? "Project" : path.startsWith("/clients") ? "Client" : path.replace("/", "");
  return { group: group?.label, page: item?.label ?? fallback };
}

const FALLBACK_NOTIFICATIONS = [
  { id: "fb1", title: "Welcome to MarKom Workplace", body: "You are all caught up — no new notifications.", time: "now", unread: false, link: null as string | null, is_read: true },
];

// Dict-driven notification kind styling — no if/else
const KIND_STYLE: Record<string, string> = {
  task: "bg-info",
  comment: "bg-warning",
  leave: "bg-success",
  meeting: "bg-primary",
  call: "bg-destructive animate-pulse",
  info: "bg-muted-foreground",
};

export function AppTopBar() {
  const { group, page } = useBreadcrumbs();
  const navigate = useNavigate();
  const { profile, signOut, user, permissions } = useAuth();
  const [focus, setFocus] = useState(false);
  const [query, setQuery] = useState("");
  const [notifs, setNotifs] = useState<typeof FALLBACK_NOTIFICATIONS>(FALLBACK_NOTIFICATIONS);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const unread = notifs.filter((n) => n.unread).length;
  const { play: playNotifSound } = useNotificationSound();

  const visibleGroups = useMemo(() => filterNavGroups(navGroups, permissions), [permissions]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setFocus(true);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, []);

  const results = useMemo(
    () =>
      query.trim()
        ? visibleGroups.flatMap((g) =>
            g.items
              .filter((i) => i.label.toLowerCase().includes(query.toLowerCase()))
              .map((i) => ({ icon: i.icon, label: i.label, path: i.path, group: g.label })),
          )
        : visibleGroups.flatMap((g) => g.items.map((i) => ({ icon: i.icon, label: i.label, path: i.path, group: g.label }))),
    [query, visibleGroups],
  );

  // Fetch real notifications — dict-driven, Pydantic-like shape
  useEffect(() => {
    if (!user) return;
    let prevUnreadIds = new Set<string>();
    const fetchNotifs = async () => {
      const data = await apiList<any>("notifications", buildQuery({
        eq__user_id: user.id,
        order: "created_at.desc",
        limit: 20,
      }));
      const rows = (data as any[]) || [];
      const mapped = rows.map((n: any) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        time: new Date(n.created_at).toLocaleDateString(),
        unread: !n.is_read,
        link: n.link,
        is_read: n.is_read,
        kind: n.kind,
      }));
      // Play sound for newly-arrived unread notifications (skip first load)
      if (prevUnreadIds.size > 0) {
        mapped.forEach((n: any) => {
          if (n.unread && !prevUnreadIds.has(n.id)) {
            playNotifSound(n.id);
          }
        });
      }
      prevUnreadIds = new Set(mapped.filter((n: any) => n.unread).map((n: any) => n.id));
      setNotifs(mapped.length > 0 ? mapped : FALLBACK_NOTIFICATIONS);
    };
    fetchNotifs();
    // Poll every 12s for new events
    const iv = setInterval(fetchNotifs, 12000);
    return () => clearInterval(iv);
  }, [user, playNotifSound]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setFocus(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const go = (path: string) => {
    navigate(path);
    setFocus(false);
    setQuery("");
  };

  const initials = profile?.full_name
    ? profile.full_name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : "U";

  return (
    <div className="relative z-30 sticky top-0 shrink-0 rounded-xl border border-border bg-background h-11 flex items-center justify-between gap-3 px-3">
      {/* Breadcrumbs */}
      <div className="min-w-0 hidden sm:block">
        <Breadcrumb>
          <BreadcrumbList className="text-[13px]">
            <BreadcrumbItem className="uppercase tracking-wide text-[11px] text-muted-foreground">{group ?? "App"}</BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage className="text-foreground text-[13px]">{page}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </div>

      <div className="flex items-center gap-2 ml-auto">
        {/* Search */}
        <div ref={ref} className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="Search pages… (Ctrl+K)"
            className="w-44 sm:w-60 md:w-64 pl-8 pr-7 h-8 text-[12px] bg-muted/30 focus:bg-background transition-colors"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setFocus(true)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setFocus(false);
                inputRef.current?.blur();
              }
            }}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="absolute right-2 text-muted-foreground hover:text-foreground p-0.5 rounded"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {focus && (
            <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-72 sm:w-80 rounded-xl border border-border bg-popover p-1.5 shadow-lg">
              <ScrollArea className="max-h-[320px]">
                {results.length === 0 && <p className="text-[12px] text-muted-foreground py-4 text-center">No matches.</p>}
                {results.map((r) => (
                  <button
                    key={r.path}
                    onClick={() => go(r.path)}
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-muted text-left"
                  >
                    <r.icon className="h-4 w-4 text-muted-foreground" />
                    <span>{r.label}</span>
                    <span className="ml-auto text-[10px] uppercase text-muted-foreground">{r.group}</span>
                  </button>
                ))}
              </ScrollArea>
            </div>
          )}
        </div>

        {/* Call */}
        {permissions.meetings !== false && (
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Start a call" onClick={() => navigate("/meetings")}>
            <Video className="h-4 w-4" />
          </Button>
        )}

        {/* Notifications */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 relative" aria-label="Notifications">
              <Bell className="h-4 w-4" />
              {unread > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-destructive text-[8px] text-white leading-none">
                  {unread}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <div className="flex items-center justify-between border-b border-border px-3 h-9">
              <span className="text-[12px] font-medium">Notifications</span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[11px] gap-1"
                onClick={async () => {
                  // Mark all read in DB + local
                  if (user) {
                    await apiUpdate("notifications", `eq__user_id=${user.id}&eq__is_read=false`, { is_read: true }).catch(() => {});
                  }
                  setNotifs((prev) => prev.map((n) => ({ ...n, unread: false, is_read: true })));
                }}
              >
                Mark all read
              </Button>
            </div>
            <ScrollArea className="max-h-[300px]">
              {notifs.length === 0 ? (
                <p className="text-[12px] text-muted-foreground p-4 text-center">You're all caught up.</p>
              ) : (
                <div className="divide-y divide-border">
                  {notifs.map((n) => (
                    <button
                      key={n.id}
                      onClick={async () => {
                        // In-app click: mark read + navigate if link
                        if ((n as any).unread && user) {
                          await apiUpdate("notifications", `eq__id=${n.id}`, { is_read: true }).catch(() => {});
                          setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, unread: false, is_read: true } : x)));
                        }
                        if ((n as any).link) navigate((n as any).link);
                      }}
                      className="flex w-full flex-col gap-1 px-3 py-2 text-left hover:bg-muted/50"
                    >
                      <div className="flex items-center gap-2">
                        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", (n as any).unread ? KIND_STYLE[(n as any).kind || "info"] : "bg-transparent")} />
                        <span className={cn("text-[12px]", (n as any).unread ? "font-medium" : "text-muted-foreground")}>{n.title}</span>
                        <span className="ml-auto text-[10px] text-muted-foreground">{n.time}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground pl-3.5 line-clamp-2">{n.body}</span>
                    </button>
                  ))}
                </div>
              )}
            </ScrollArea>
          </PopoverContent>
        </Popover>

        {/* Profile */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" aria-label="Profile">
              <Avatar className="h-7 w-7">
                <AvatarFallback className="bg-primary/15 text-primary text-[11px] leading-none">{initials}</AvatarFallback>
              </Avatar>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>
              <div className="flex flex-col">
                <span className="text-[12px] font-medium">{profile?.full_name || "User"}</span>
                <span className="text-[11px] text-muted-foreground">{profile?.email || profile?.full_name || ""}</span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {permissions.settings !== false && (
              <DropdownMenuItem className="text-[12px] gap-2" onSelect={() => navigate("/settings")}>
                Settings
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="text-[12px] gap-2 text-destructive" onSelect={signOut}>
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}