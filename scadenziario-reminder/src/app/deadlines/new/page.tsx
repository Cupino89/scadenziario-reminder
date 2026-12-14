import AuthGuard from "@/components/AuthGuard";
import AppShell from "@/components/AppShell";
import NewDeadlineWithAi from "@/components/NewDeadlineWithAi";

export default function NewDeadlinePage() {
  return (
    <AuthGuard>
      <AppShell>
        <h1 className="text-3xl font-bold">Nuova scadenza</h1>
        <p className="text-slate-500">Compila il modulo, oppure descrivi la scadenza a parole e lascia che l’AI lo prepari per te.</p>
        <NewDeadlineWithAi />
      </AppShell>
    </AuthGuard>
  );
}
