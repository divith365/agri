import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { BookletWorkspaceDTO } from '@agri/shared';
import { BookletMarkingWorkspace } from '../../components/BookletMarkingWorkspace';
import { api } from '../../lib/api';

export function ValuatorBookletPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [workspace, setWorkspace] = useState<BookletWorkspaceDTO | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    api.valuation
      .openBooklet(id)
      .then(setWorkspace)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to open booklet'));
  }, [id]);

  if (error) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</div>
        <button
          type="button"
          onClick={() => navigate('/valuator')}
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
        >
          Back to Queue
        </button>
      </div>
    );
  }
  if (!workspace) {
    return <div className="p-8 text-center text-sm text-slate-500">Opening booklet workspace...</div>;
  }

  return (
    <BookletMarkingWorkspace
      mode="valuator"
      initialWorkspace={workspace}
      onBack={() => navigate('/valuator')}
    />
  );
}
