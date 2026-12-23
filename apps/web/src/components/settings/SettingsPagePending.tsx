import { Skeleton } from "../ui/skeleton";

export function SettingsPagePending() {
  return (
    <div aria-busy="true" className="min-h-0 overflow-hidden px-6 py-8">
      <div className="mx-auto max-w-3xl space-y-7" aria-hidden="true">
        {["first", "second"].map((group) => (
          <div key={group} className="space-y-3">
            <Skeleton className="h-4 w-28" />
            <div className="divide-y rounded-2xl border">
              {["top", "bottom"].map((row) => (
                <div key={row} className="flex items-center gap-6 p-4">
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-3 w-1/3" />
                    <Skeleton className="h-3 w-3/4" />
                  </div>
                  <Skeleton shape="pill" className="h-5 w-9" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
