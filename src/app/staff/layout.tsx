import type { Metadata, Viewport } from "next";

// The staff app: employees' own schedule on their phone. Its own simple layout (no sidebar), kept
// out of search engines, and sign-in links are never sent on to other sites.
export const metadata: Metadata = {
  title: "My schedule",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  manifest: "/staff/manifest.webmanifest",
  icons: { icon: "/staff/icon.svg", apple: "/staff/icon.svg" },
  appleWebApp: { capable: true, title: "Schedule", statusBarStyle: "default" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b1220" };

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return <div className="mx-auto w-full max-w-md px-4 pt-5 pb-10">{children}</div>;
}
