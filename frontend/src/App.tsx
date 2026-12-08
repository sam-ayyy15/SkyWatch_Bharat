import { lazy, Suspense, type ReactNode } from "react"
import { createBrowserRouter, Link, RouterProvider } from "react-router"
import { Loader2 } from "lucide-react"
import { AppShell } from "@/components/app-shell"

// One chunk per page: the map's WebGL stack and the charts load only where used.
const Overview = lazy(() => import("@/pages/overview"))
const MapPage = lazy(() => import("@/pages/map"))
const Analytics = lazy(() => import("@/pages/analytics"))
const Status = lazy(() => import("@/pages/status"))
const Sources = lazy(() => import("@/pages/sources"))
const StatePage = lazy(() => import("@/pages/state"))

function Loading() {
  return (
    <div role="status" className="grid min-h-[60dvh] place-items-center text-sm text-muted-foreground">
      <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> Loading…</span>
    </div>
  )
}

const page = (el: ReactNode) => <Suspense fallback={<Loading />}>{el}</Suspense>

function NotFound() {
  return (
    <div className="grid min-h-[60dvh] place-items-center px-4 text-center">
      <div>
        <p className="text-sm text-muted-foreground">Error 404</p>
        <h1 className="mt-2 text-3xl font-semibold">There is no page at this address</h1>
        <Link to="/" className="mt-6 inline-block rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary/90">Go to the overview</Link>
      </div>
    </div>
  )
}

function RouteError() {
  return (
    <div role="alert" className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="mt-2 text-sm text-muted-foreground">Reload the page to try again.</p>
        <button type="button" onClick={() => window.location.reload()} className="mt-6 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground">Reload</button>
      </div>
    </div>
  )
}

const router = createBrowserRouter([
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: page(<Overview />) },
      { path: "map", element: page(<MapPage />) },
      { path: "analytics", element: page(<Analytics />) },
      { path: "status", element: page(<Status />) },
      { path: "sources", element: page(<Sources />) },
      { path: "state/:slug", element: page(<StatePage />) },
      { path: "*", element: <NotFound /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
