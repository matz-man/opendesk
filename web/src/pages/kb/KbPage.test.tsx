import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/ui/confirm";
import { TooltipProvider } from "@/components/ui/tooltip";
import { i18n } from "@/i18n";
import { useSession } from "@/lib/session";
import { installMock } from "@/mock";
import { db } from "@/mock/db";
import KbPage from "./KbPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ARTICLES = 250;
const COLLECTIONS = 12;

beforeAll(() => {
  installMock();
  const ws = db.workspaces[0];
  const [article] = ws.articles;
  ws.collections = Array.from({ length: COLLECTIONS }, (_, i) => ({ id: `col-${i}`, name: `Collection ${String(i).padStart(2, "0")}`, slug: `col-${i}`, description: "", position: i, article_count: 0 }));
  ws.articles = Array.from({ length: ARTICLES }, (_, i) => ({ ...article, id: `art-${i}`, title: `Article ${i}`, slug: `article-${i}`, brand_id: null, collection_id: `col-${i % COLLECTIONS}`, status: "published" as const, views: 1 }));
});

const cleanups: (() => Promise<void>)[] = [];
beforeEach(async () => {
  await i18n.changeLanguage("en");
  localStorage.clear();
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

async function open(url = "/kb") {
  const { workspace } = db.workspaces[0];
  useSession.setState({ workspaceId: workspace.id, memberships: [{ workspace, role: "owner" }] as never });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute({ component: Outlet });
  const app = createRoute({ getParentRoute: () => rootRoute, id: "app", component: Outlet });
  const kb = createRoute({ getParentRoute: () => app, path: "/kb", validateSearch: (s: Record<string, unknown>): { collection?: string } => ({ collection: s.collection as string | undefined }), component: KbPage });
  const router = createRouter({ routeTree: rootRoute.addChildren([app.addChildren([kb])]), history: createMemoryHistory({ initialEntries: [url] }), defaultPendingMinMs: 0 });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(async () => {
    await act(async () => root.unmount());
    host.remove();
    qc.clear();
  });
  await router.load();
  await act(async () =>
    root.render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <ConfirmProvider>
            <RouterProvider router={router} />
          </ConfirmProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  );
  const rows = () => host.querySelectorAll('[role="listitem"]').length;
  const cards = () => [...host.querySelectorAll("#kb-collections a")].map((a) => a.textContent ?? "");
  const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-controls="kb-collections"]');
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(rows()).toBeGreaterThan(0);
  }, 10_000);
  return { host, router, rows, cards, toggle };
}

it("counts and lists every article, past the first page", async () => {
  const { host, rows, cards } = await open();
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(rows()).toBe(ARTICLES);
  }, 10_000);
  expect(cards()[0]).toContain(`${ARTICLES} articles`);
  expect(host.textContent).toContain(`Published${ARTICLES}`);
}, 30_000);

it("shows two rows of collections until asked for all of them, keeping the open one in sight", async () => {
  const { router, cards, toggle } = await open("/kb?collection=col-10");
  // "All articles" and seven collections, the open one among them.
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(cards()).toHaveLength(8);
  });
  expect(cards().some((c) => c.startsWith("Collection 10"))).toBe(true);
  expect(toggle()!.textContent).toBe(`Show all ${COLLECTIONS} collections`);
  expect(toggle()!.getAttribute("aria-expanded")).toBe("false");

  await act(async () => toggle()!.click());
  expect(cards()).toHaveLength(COLLECTIONS + 1);
  expect(toggle()!.getAttribute("aria-expanded")).toBe("true");
  expect(localStorage.getItem("od-kb-collections")).toBe("all");

  await act(async () => toggle()!.click());
  expect(cards()).toHaveLength(8);
  expect(router.state.location.search).toEqual({ collection: "col-10" });
}, 30_000);
