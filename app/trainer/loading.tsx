import { PageSkeleton } from "@/components/ui/PageTitle";

export default function Loading() {
  return (
    <main className="min-h-screen bg-black px-3 pt-5 md:p-5">
      <div className="mx-auto max-w-3xl">
        <PageSkeleton />
      </div>
    </main>
  );
}
