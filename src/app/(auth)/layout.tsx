import { Logo, Wordmark } from "@/components/brand";

/** Layout for sign-in and setup pages: the logo and a centered white card, no sidebar. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-8">
      <div className="w-full max-w-105">
        <div className="mb-5.5 flex items-center justify-center gap-2.5">
          <Logo size={40} />
          <Wordmark className="text-xl" />
        </div>
        {children}
      </div>
    </main>
  );
}

