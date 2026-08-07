import { useState } from "react";
import { AppSidebar, SidebarContent } from "./AppSidebar";
import { AppTopBar } from "./AppTopBar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Menu } from "lucide-react";
import { StackedLogo } from "./StackedLogo";

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex min-h-screen gap-3 p-3">
      <AppSidebar />

      <div className="flex-1 flex flex-col gap-3 min-w-0">
        {/* Mobile header */}
        <header className="sticky top-0 z-40 flex md:hidden items-center justify-between rounded-xl border border-border bg-background px-3 h-11">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="h-7 w-7">
                <Menu className="h-4 w-4" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="p-0 w-52 bg-sidebar">
              <div className="flex flex-col h-full">
                <SidebarContent onNavigate={() => setOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
          <div className="flex items-center gap-1.5">
            <StackedLogo size={16} />
            <span className="font-bold uppercase tracking-[0.08em] text-[14px] text-foreground">Markom Workplace</span>
          </div>
          <div className="w-7" />
        </header>

        <AppTopBar />

        <main className="flex-1 overflow-hidden rounded-xl border border-border bg-background">
          {children}
        </main>
      </div>
    </div>
  );
}
