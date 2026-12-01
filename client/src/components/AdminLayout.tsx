import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Activity, ArrowLeft, Coins, LogOut, MessageSquare, Settings, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const sections = [
  { href: "/observability-admin", label: "Observability", detail: "Requests, traffic & errors", icon: Activity },
  { href: "/ai-usage-admin", label: "AI usage", detail: "Spend & allowances", icon: Coins },
  { href: "/feedback-admin", label: "Feedback", detail: "Reports & suggestions", icon: MessageSquare },
  { href: "/settings-admin", label: "Settings", detail: "Models & routing", icon: Settings },
];

export function AdminLayout({ title, description, user, onLogout, actions, children }: {
  title: string; description: ReactNode; user?: { displayName: string; email: string };
  onLogout?: () => void; actions?: ReactNode; children: ReactNode;
}) {
  const [location] = useLocation();
  const logout = onLogout ?? (async () => {
    const response = await fetch("/auth/logout", { method: "POST" });
    if (response.ok) window.location.assign("/");
  });
  return (
    <div className="min-h-screen bg-muted/20">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-primary/10 p-2 text-primary"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></div>
            <div><p className="font-semibold">VictronDesigner <span className="text-muted-foreground font-normal">/ Admin</span></p>
              {user && <p className="max-w-[240px] truncate text-xs text-muted-foreground" title={user.email}>{user.email}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" asChild><Link href="/"><ArrowLeft className="mr-2 h-4 w-4" />Designer</Link></Button>
            <Button variant="outline" size="sm" onClick={logout}><LogOut className="mr-2 h-4 w-4" />Sign out</Button>
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <nav aria-label="Admin sections" className="mb-8 grid grid-cols-2 gap-2 md:grid-cols-4">
          {sections.map(({ href, label, detail, icon: Icon }) => (
            <Link key={href} href={href} aria-current={location === href ? "page" : undefined}
              className={cn("flex min-w-0 items-center gap-3 rounded-xl border px-3 py-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4", location === href ? "border-primary/40 bg-primary/10 text-primary" : "bg-background text-muted-foreground hover:bg-muted hover:text-foreground")}>
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="min-w-0"><span className="block font-semibold">{label}</span><span className="hidden text-xs text-muted-foreground lg:block">{detail}</span></span>
            </Link>
          ))}
        </nav>
        <main id="admin-content" className="min-w-0 space-y-6">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
            <div className="min-w-0 max-w-3xl"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1><div className="mt-2 text-sm text-muted-foreground">{description}</div></div>
            {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
