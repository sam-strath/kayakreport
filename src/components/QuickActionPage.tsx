import React, { useEffect, useState } from 'react';
import { CheckCircle, Clock, Waves } from 'lucide-react';
import type { TripRecord } from '../../shared/domain';
import { api } from '../lib/api';

interface QuickActionPageProps {
  actionToken: string;
}

export const QuickActionPage: React.FC<QuickActionPageProps> = ({
  actionToken,
}) => {
  const [trip, setTrip] = useState<Omit<TripRecord, 'paddlerActionToken'> | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .getQuickTrip(actionToken)
      .then((r) => setTrip(r.trip))
      .catch((e) => setError(e instanceof Error ? e.message : 'Invalid link'));
  }, [actionToken]);

  const handleComplete = async () => {
    setBusy(true);
    try {
      const res = await api.quickComplete(actionToken);
      setTrip(res.trip);
      setDoneMsg('Checked in SAFE! Overdue alarms disarmed and safety contact updated.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtend = async (mins: number) => {
    setBusy(true);
    try {
      const res = await api.quickExtend(actionToken, mins);
      setTrip(res.trip);
      setDoneMsg(
        `ETA extended by +${mins} mins (new ETA: ${new Date(
          res.trip.etaAt
        ).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}).`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-5 shadow-2xl">
        <div className="flex items-center gap-2.5">
          <Waves className="w-7 h-7 text-sky-400" />
          <h1 className="text-lg font-black text-white">
            PaddleSafe 1-Tap Check-In
          </h1>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-950 border border-red-700 text-red-200 text-sm">
            {error}
          </div>
        )}

        {doneMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-950 border border-emerald-600 text-emerald-200 text-sm font-semibold">
            {doneMsg}
          </div>
        )}

        {trip && (
          <>
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 text-sm space-y-1">
              <div className="font-bold text-white">
                {trip.startLocationName} → {trip.destinationSummary}
              </div>
              <div className="text-xs text-slate-400">
                Status: <strong className="text-sky-300">{trip.status}</strong> • ETA:{' '}
                {new Date(trip.etaAt).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </div>
            </div>

            {trip.status !== 'completed' && (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleComplete}
                  className="w-full py-5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-lg flex items-center justify-center gap-2"
                >
                  <CheckCircle className="w-6 h-6" /> I'M BACK SAFELY
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleExtend(30)}
                    className="py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-sm flex items-center justify-center gap-1.5"
                  >
                    <Clock className="w-4 h-4 text-sky-400" /> Extend +30m
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleExtend(60)}
                    className="py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-sm flex items-center justify-center gap-1.5"
                  >
                    <Clock className="w-4 h-4 text-sky-400" /> Extend +60m
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
