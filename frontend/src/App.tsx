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

function Loading() {
  return (
    <div role="status" className="grid min-h-[60dvh] place-items-center text-sm text-muted-foreground">
      <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Loading…</span>
    </div>
  )
}

const page = (el: ReactNode) => <Suspense fallback={<Loading />}>{el}</Suspense>

function NotFound() {
  return (
    <div className="grid min-h-[60dvh] place-items-center px-4 text-center">
      <div>
        <p className="font-mono text-sm text-primary">404</p>
        <h1 className="mt-2 text-3xl font-semibold">Nothing on the radar here</h1>
        <Link to="/" className="mt-6 inline-block rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">Back to the overview</Link>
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
        <button type="button" onClick={() => window.location.reload()} className="mt-6 cursor-pointer rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground">Reload</button>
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
      { path: "*", element: <NotFound /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
