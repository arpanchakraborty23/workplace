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
import {
  Search, Video, Bell, LogOut, X, CheckSquare, MessageSquare,
  Calendar, ScrollText, CheckCheck, Sparkles, Inbox,
} from "lucide-react";
import { apiList, apiUpdate, buildQuery } from "@/lib/api";
import { useNotificationSound } from "@/hooks/use-notification-sound";
import { MANUAL_STATUSES, presenceMeta, setMyPresence, usePresence } from "@/lib/presence";
import { PresenceDot } from "@/components/PresenceDot";

function useBreadcrumbs() {
  const location = useLocation();
  const path = location.pathname;
  const item = navItems.find((i) => path === i.path || (i.path !== "/" && path.startsWith(i.path)));
  const group = navGroups.find((g) => g.items.some((i) => i.path === item?.path));
  const fallback = path.startsWith("/projects") ? "Project" : path.startsWith("/clients") ? "Client" : path.replace("/", "");
  return { group: group?.label, page: item?.label ?? fallback };
}

function formatRelativeTime(isoString?: string): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString;
  const now = new Date();
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 45) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getNotificationBadge(kind?: string) {
  switch (kind) {
    case "task":
      return { icon: CheckSquare, bg: "bg-blue-500/10 text-blue-500 border-blue-500/20" };
    case "comment":
    case "chat":
      return { icon: MessageSquare, bg: "bg-amber-500/10 text-amber-500 border-amber-500/20" };
    case "leave":
    case "attendance":
      return { icon: Calendar, bg: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20" };
    case "meeting":
    case "call":
      return { icon: Video, bg: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20" };
    case "policy":
      return { icon: ScrollText, bg: "bg-purple-500/10 text-purple-500 border-purple-500/20" };
    default:
      return { icon: Bell, bg: "bg-primary/10 text-primary border-primary/20" };
  }
}

const FALLBACK_NOTIFICATIONS = [
  { id: "fb1", title: "Welcome to MarKom Workplace", body: "You are all caught up — no new notifications.", time: "Just now", unread: false, link: null as string | null, is_read: true, kind: "info" },
];

export function AppTopBar() {
  const { group, page } = useBreadcrumbs();
  const navigate = useNavigate();
  const { profile, signOut, user, permissions } = useAuth();
  const [focus, setFocus] = useState(false);
  const [query, setQuery] = useState("");
  const [notifs, setNotifs] = useState<typeof FALLBACK_NOTIFICATIONS>(FALLBACK_NOTIFICATIONS);
  const [notifFilter, setNotifFilter] = useState<"all" | "unread">("all");
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const unread = notifs.filter((n) => n.unread).length;
  const { play: playNotifSound } = useNotificationSound();
  const { presence, refresh: refreshPresence } = usePresence();
  const [settingPresence, setSettingPresence] = useState(false);
  const presenceStatus = presence?.effective_status || "offline";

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

  const filteredNotifs = useMemo(() => {
    if (notifFilter === "unread") return notifs.filter((n) => n.unread);
    return notifs;
  }, [notifFilter, notifs]);

  // Fetch real notifications — dict-driven, Pydantic-like shape
  useEffect(() => {
    if (!user) return;
    let prevUnreadIds = new Set<string>();
    const fetchNotifs = async () => {
      const data = await apiList<any>("notifications", buildQuery({
        eq__user_id: user.id,
        order: "created_at.desc",
        limit: 25,
      }));
      const rows = (data as any[]) || [];
      const mapped = rows.map((n: any) => ({
        id: n.id,
        title: n.title,
        body: n.body,
        time: formatRelativeTime(n.created_at),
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
    // Poll every 7s for new events + on tab focus
    const iv = setInterval(fetchNotifs, 7000);
    const onFocus = () => fetchNotifs();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(iv);
      window.removeEventListener("focus", onFocus);
    };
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
              <Bell className={cn("h-4 w-4 transition-colors", unread > 0 ? "text-foreground" : "text-muted-foreground")} />
              {unread > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] px-1 items-center justify-center rounded-full bg-destructive text-[9px] font-semibold text-white leading-none shadow-sm">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-destructive/60 opacity-75" />
                  <span className="relative">{unread > 99 ? "99+" : unread}</span>
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[360px] p-0 shadow-xl border-border bg-popover">
            <div className="flex items-center justify-between border-b border-border px-3.5 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold">Notifications</span>
                {unread > 0 && (
                  <span className="bg-destructive/15 text-destructive text-[10px] font-medium px-1.5 py-0.5 rounded-full">
                    {unread} new
                  </span>
                )}
              </div>
              {unread > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 text-[11px] gap-1 px-2 text-muted-foreground hover:text-foreground"
                  onClick={async () => {
                    // Mark all read in DB + local
                    if (user) {
                      await apiUpdate("notifications", `eq__user_id=${user.id}&eq__is_read=false`, { is_read: true }).catch(() => {});
                    }
                    setNotifs((prev) => prev.map((n) => ({ ...n, unread: false, is_read: true })));
                  }}
                >
                  <CheckCheck className="h-3 w-3" /> Mark all read
                </Button>
              )}
            </div>

            {/* Filter tabs: All vs Unread */}
            <div className="flex border-b border-border/60 bg-muted/20 px-3 py-1 gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => setNotifFilter("all")}
                className={cn(
                  "px-2.5 py-1 rounded-md transition-colors font-medium",
                  notifFilter === "all" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                All ({notifs.length})
              </button>
              <button
                type="button"
                onClick={() => setNotifFilter("unread")}
                className={cn(
                  "px-2.5 py-1 rounded-md transition-colors font-medium flex items-center gap-1",
                  notifFilter === "unread" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                Unread {unread > 0 && <span className="bg-destructive/20 text-destructive text-[9px] font-bold px-1 rounded-full">{unread}</span>}
              </button>
            </div>

            <ScrollArea className="max-h-[340px]">
              {filteredNotifs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
                  <div className="h-9 w-9 rounded-full bg-muted/50 flex items-center justify-center mb-2">
                    <Inbox className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <p className="text-[12px] font-medium text-foreground">
                    {notifFilter === "unread" ? "No unread notifications" : "No notifications yet"}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {notifFilter === "unread" ? "You're all caught up on your alerts." : "Alerts and updates will show up here."}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-border/50">
                  {filteredNotifs.map((n) => {
                    const badge = getNotificationBadge((n as any).kind);
                    const IconComp = badge.icon;
                    return (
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
                        className={cn(
                          "flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left transition-colors",
                          (n as any).unread ? "bg-primary/[0.04] hover:bg-muted/60" : "hover:bg-muted/40"
                        )}
                      >
                        <div className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border", badge.bg)}>
                          <IconComp className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <span className={cn("text-[12px] leading-tight truncate", (n as any).unread ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>
                              {n.title}
                            </span>
                            <span className="shrink-0 text-[10px] text-muted-foreground font-mono">
                              {n.time}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2">
                            {n.body}
                          </p>
                        </div>
                        {(n as any).unread && (
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </PopoverContent>
        </Popover>

        {/* Profile */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8 rounded-full" aria-label={`Profile (${presenceMeta(presenceStatus).label})`}>
              <span className="relative inline-flex">
                <Avatar className="h-7 w-7">
                  <AvatarFallback className="bg-primary/15 text-primary text-[11px] leading-none">{initials}</AvatarFallback>
                </Avatar>
                <PresenceDot status={presenceStatus} size="xs" className="absolute -bottom-0.5 -right-0.5" />
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel>
              <div className="flex flex-col">
                <span className="text-[12px] font-medium">{profile?.full_name || "User"}</span>
                <span className="text-[11px] text-muted-foreground">{profile?.email || profile?.full_name || ""}</span>
                <span className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <PresenceDot status={presenceStatus} size="xs" className="ring-0" />
                  {presenceMeta(presenceStatus).label}
                  {presence?.message ? <span className="truncate italic">· {presence.message}</span> : null}
                </span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {MANUAL_STATUSES.map((s) => (
              <DropdownMenuItem
                key={s.value}
                className="text-[12px] gap-2"
                disabled={settingPresence}
                onSelect={async (e) => {
                  e.preventDefault();
                  setSettingPresence(true);
                  try {
                    await setMyPresence(s.value);
                    await refreshPresence();
                  } catch {
                    /* keep last known */
                  }
                  setSettingPresence(false);
                }}
              >
                <PresenceDot status={s.value} size="xs" className="ring-0" />
                {s.label}
                {presence?.status === s.value && presence?.source === "manual" && (
                  <span className="ml-auto text-[10px] text-primary">●</span>
                )}
              </DropdownMenuItem>
            ))}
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