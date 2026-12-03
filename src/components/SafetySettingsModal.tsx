import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Plus,
  Sailboat,
  Send,
  Smartphone,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  CraftProfile,
  LaunchPreset,
  SafetyContact,
} from '../../shared/domain';
import { api, getApiBaseUrl, setApiBaseUrl, type MeResponse } from '../lib/api';

interface SafetySettingsModalProps {
  me: MeResponse;
  initialTab?: 'contacts' | 'crafts' | 'account';
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

export const SafetySettingsModal: React.FC<SafetySettingsModalProps> = ({
  me,
  initialTab = 'contacts',
  onClose,
  onRefresh,
}) => {
  const [tab, setTab] = useState<'contacts' | 'crafts' | 'account'>(initialTab);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // New / Edit Safety Contact form
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [cName, setCName] = useState('');
  const [cRel, setCRel] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cNtfy, setCNtfy] = useState('');
  const [cTelegram, setCTelegram] = useState('');
  const [cNotifyStart, setCNotifyStart] = useState(true);
  const [cNotifyReturn, setCNotifyReturn] = useState(true);
  const [cSmsRoutine, setCSmsRoutine] = useState(false);
  const [cIsPrimary, setCIsPrimary] = useState(me.contacts.length === 0);

  // New / Edit Craft form
  const [editingCraftId, setEditingCraftId] = useState<string | null>(null);
  const [kName, setKName] = useState('');
  const [kType, setKType] = useState<CraftProfile['craftType']>('sea_kayak');
  const [kHull, setKHull] = useState('');
  const [kDeck, setKDeck] = useState('');
  const [kPaddle, setKPaddle] = useState('');
  const [kGear, setKGear] = useState('');
  const [kVhf, setKVhf] = useState('');
  const [kVehicle, setKVehicle] = useState('');

  // Account & Custom Launch Spots
  const [uName, setUName] = useState(me.user.name);
  const [uPhone, setUPhone] = useState(me.user.phone);
  const [serverUrl, setServerUrl] = useState(getApiBaseUrl());
  const [newSpotName, setNewSpotName] = useState('');
  const [newSpotLat, setNewSpotLat] = useState('');
  const [newSpotLng, setNewSpotLng] = useState('');

  const resetContactForm = () => {
    setEditingContactId(null);
    setCName('');
    setCRel('');
    setCPhone('');
    setCEmail('');
    setCNtfy('');
    setCTelegram('');
    setCNotifyStart(true);
    setCNotifyReturn(true);
    setCSmsRoutine(false);
    setCIsPrimary(me.contacts.length === 0);
  };

  const loadContactForEdit = (c: SafetyContact) => {
    setEditingContactId(c.id);
    setCName(c.name);
    setCRel(c.relationship);
    setCPhone(c.phone);
    setCEmail(c.email);
    setCNtfy(c.ntfyTopic || '');
    setCTelegram(c.telegramChatId || '');
    setCNotifyStart(c.notifyOnStart);
    setCNotifyReturn(c.notifyOnReturn);
    setCSmsRoutine(c.smsOnRoutine);
    setCIsPrimary(c.isPrimary);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    if (!cPhone.trim() && !cEmail.trim() && !cNtfy.trim() && !cTelegram.trim()) {
      setError('Add at least one phone number, email, Ntfy topic, or Telegram Chat ID.');
      return;
    }
    try {
      const payload = {
        name: cName,
        relationship: cRel,
        phone: cPhone,
        email: cEmail,
        ntfyTopic: cNtfy,
        telegramChatId: cTelegram,
        notifyOnStart: cNotifyStart,
        notifyOnReturn: cNotifyReturn,
        smsOnRoutine: cSmsRoutine,
        isPrimary: cIsPrimary,
      };
      if (editingContactId) {
        await api.updateContact(editingContactId, payload);
        setFeedback('Safety contact updated.');
      } else {
        await api.createContact(payload);
        setFeedback('Safety contact saved.');
      }
      resetContactForm();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contact');
    }
  };

  const handleTestContact = async (id: string, name: string) => {
    setError(null);
    setFeedback(`Sending test alert to ${name}…`);
    try {
      const res = await api.testContact(id);
      setFeedback(
        res.sentChannels.length > 0
          ? `Test alert dispatched to ${name} via: ${res.sentChannels.join(', ')}`
          : `No active channels configured on ${name}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test alert failed');
    }
  };

  const resetCraftForm = () => {
    setEditingCraftId(null);
    setKName('');
    setKType('sea_kayak');
    setKHull('');
    setKDeck('');
    setKPaddle('');
    setKGear('');
    setKVhf('');
    setKVehicle('');
  };

  const handleSaveCraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const payload = {
        name: kName || 'Sea Kayak',
        craftType: kType,
        hullColor: kHull,
        deckColor: kDeck,
        paddleColor: kPaddle,
        paddlerGearColors: kGear,
        vhfCallsignOrPlb: kVhf,
        vehicleDetails: kVehicle,
        isDefault: true,
      };
      if (editingCraftId) {
        await api.updateCraft(editingCraftId, payload);
      } else {
        await api.createCraft(payload);
      }
      resetCraftForm();
      setFeedback('Kayak & safety gear profile saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save kayak');
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await setApiBaseUrl(serverUrl);
      await api.updatePreferences({ name: uName, phone: uPhone });
      setFeedback('Account settings saved.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save preferences');
    }
  };

  const handleAddCustomSpot = async () => {
    const lat = parseFloat(newSpotLat);
    const lng = parseFloat(newSpotLng);
    if (!newSpotName.trim() || isNaN(lat) || isNaN(lng)) {
      setError('Enter a spot name and valid decimal latitude & longitude.');
      return;
    }
    const nextSpots: LaunchPreset[] = [
      ...(me.user.customLocations || []),
      {
        id: `custom_${Date.now()}`,
        name: newSpotName.trim(),
        subtitle: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
      },
    ];
    await api.updatePreferences({ customLocations: nextSpots });
    setNewSpotName('');
    setNewSpotLat('');
    setNewSpotLng('');
    setFeedback('Saved custom launch spot.');
    await onRefresh();
  };

  const generateRandomNtfyTopic = () => {
    const rand = Math.random().toString(36).slice(2, 8);
    setCNtfy(`mull-kayak-${rand}`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-slate-900 border border-slate-800 w-full max-w-2xl max-h-[92vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <h2 className="text-lg font-bold text-white">
            Safety Contacts, Kayak Profile & Channels
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 p-2 bg-slate-950 border-b border-slate-800">
          <button
            type="button"
            onClick={() => setTab('contacts')}
            className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
              tab === 'contacts'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <UserCheck className="w-4 h-4" /> Safety Contacts ({me.contacts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('crafts')}
            className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
              tab === 'crafts'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sailboat className="w-4 h-4" /> Kayak & Gear ({me.crafts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('account')}
            className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 ${
              tab === 'account'
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Smartphone className="w-4 h-4" /> Spots & Device
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {feedback && (
            <div className="p-3 rounded-xl bg-emerald-950/70 border border-emerald-700 text-emerald-200 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-red-950/70 border border-red-700 text-red-200 text-xs">
              {error}
            </div>
          )}

          {tab === 'contacts' && (
            <>
              {/* Server Channel Status Strip */}
              <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs space-y-1">
                <div className="font-semibold text-slate-300 flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5 text-sky-400" /> Server Alert Channels:
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <span className="px-2 py-0.5 rounded-md bg-emerald-950 text-emerald-300 border border-emerald-800">
                    Ntfy Push: Live (Free iOS/Android App)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border ${
                      me.channels.email
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                        : 'bg-amber-950/60 text-amber-300 border-amber-800'
                    }`}
                  >
                    Email: {me.channels.email ? 'Live (Resend)' : 'Simulated (set RESEND_API_KEY)'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md border ${
                      me.channels.sms
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                        : 'bg-amber-950/60 text-amber-300 border-amber-800'
                    }`}
                  >
                    SMS: {me.channels.sms ? 'Live (Twilio)' : 'Simulated (set TWILIO_*)'}
                  </span>
                </div>
              </div>

              {/* Saved Contacts List */}
              {me.contacts.length > 0 && (
                <div className="space-y-2.5">
                  {me.contacts.map((c) => (
                    <div
                      key={c.id}
                      className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-white">{c.name}</span>
                          {c.isPrimary ? (
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-600/30 text-sky-300 border border-sky-500/40">
                              Primary
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">
                              Backup (+45m Escalation)
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 mt-1 space-x-2">
                          {c.phone && <span>📱 {c.phone}</span>}
                          {c.email && <span>✉️ {c.email}</span>}
                          {c.ntfyTopic && <span>🔔 ntfy.sh/{c.ntfyTopic}</span>}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Routine start/return: {c.smsOnRoutine ? 'SMS + Quiet' : 'Quiet only (SMS reserved for +30m overdue)'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleTestContact(c.id, c.name)}
                          className="px-2.5 py-1.5 rounded-xl bg-sky-950 hover:bg-sky-900 text-sky-300 border border-sky-800 text-xs font-semibold flex items-center gap-1"
                        >
                          <Send className="w-3.5 h-3.5" /> Test
                        </button>
                        <button
                          type="button"
                          onClick={() => loadContactForEdit(c)}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteContact(c.id);
                            await onRefresh();
                          }}
                          className="p-1.5 rounded-xl bg-red-950/60 hover:bg-red-900/60 text-red-300"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Add / Edit Contact Form */}
              <form
                onSubmit={handleSaveContact}
                className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3"
              >
                <h3 className="text-sm font-bold text-white">
                  {editingContactId ? 'Edit Safety Contact' : 'Add Safety Contact'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={cName}
                    onChange={(e) => setCName(e.target.value)}
                    placeholder="Contact Name (e.g. Kirsty)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={cRel}
                    onChange={(e) => setCRel(e.target.value)}
                    placeholder="Relationship (e.g. Partner / Shore Watch)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="tel"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    placeholder="Mobile for Overdue SMS (+447...)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="email"
                    value={cEmail}
                    onChange={(e) => setCEmail(e.target.value)}
                    placeholder="Email Address"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                </div>

                <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-sky-300">
                      Instant Free Push via Ntfy App (works immediately on iOS & Android!)
                    </label>
                    <button
                      type="button"
                      onClick={generateRandomNtfyTopic}
                      className="text-xs text-sky-400 underline font-semibold"
                    >
                      Generate Topic
                    </button>
                  </div>
                  <input
                    type="text"
                    value={cNtfy}
                    onChange={(e) => setCNtfy(e.target.value)}
                    placeholder="e.g. mull-kayak-safety-8291"
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white"
                  />
                  <p className="text-[11px] text-slate-400">
                    Safety contact installs the free <strong>ntfy</strong> app (App Store / Play Store) and subscribes to this topic: quiet ping on launch, loud siren alarm if +30m overdue!
                  </p>
                </div>

                <div className="space-y-2 text-xs text-slate-300 pt-1">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cIsPrimary}
                      onChange={(e) => setCIsPrimary(e.target.checked)}
                      className="rounded accent-sky-500"
                    />
                    <span>Set as Primary Safety Contact (uncheck to save as +45m Backup Contact)</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cNotifyStart}
                      onChange={(e) => setCNotifyStart(e.target.checked)}
                      className="rounded accent-sky-500"
                    />
                    <span>Send quiet notification + live map link when trip starts</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cNotifyReturn}
                      onChange={(e) => setCNotifyReturn(e.target.checked)}
                      className="rounded accent-sky-500"
                    />
                    <span>Send quiet confirmation when back safely</span>
                  </label>
                  <label className="flex items-center gap-2 text-amber-300">
                    <input
                      type="checkbox"
                      checked={cSmsRoutine}
                      onChange={(e) => setCSmsRoutine(e.target.checked)}
                      className="rounded accent-amber-500"
                    />
                    <span>Also send SMS on routine start/finish (leave off to avoid SMS fatigue; overdue ALWAYS sends SMS)</span>
                  </label>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="submit"
                    className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
                  >
                    {editingContactId ? 'Update Contact' : 'Save Safety Contact'}
                  </button>
                  {editingContactId && (
                    <button
                      type="button"
                      onClick={resetContactForm}
                      className="px-3 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            </>
          )}

          {tab === 'crafts' && (
            <>
              <p className="text-xs text-slate-400">
                Matches RYA SafeTrx vessel details: automatically packaged into the HM Coastguard (999) briefing card if your trip goes overdue.
              </p>

              {me.crafts.map((cr) => (
                <div
                  key={cr.id}
                  className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3"
                >
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-white text-sm">{cr.name}</div>
                    <div className="text-slate-400">
                      Hull: {cr.hullColor || '—'} • Deck: {cr.deckColor || '—'} • Paddle: {cr.paddleColor || '—'}
                    </div>
                    {cr.paddlerGearColors && (
                      <div className="text-slate-400">Gear: {cr.paddlerGearColors}</div>
                    )}
                    {cr.vhfCallsignOrPlb && (
                      <div className="text-sky-300">Comms/PLB: {cr.vhfCallsignOrPlb}</div>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCraftId(cr.id);
                        setKName(cr.name);
                        setKType(cr.craftType);
                        setKHull(cr.hullColor);
                        setKDeck(cr.deckColor);
                        setKPaddle(cr.paddleColor);
                        setKGear(cr.paddlerGearColors);
                        setKVhf(cr.vhfCallsignOrPlb);
                        setKVehicle(cr.vehicleDetails);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 text-xs text-slate-200"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteCraft(cr.id);
                        await onRefresh();
                      }}
                      className="p-1.5 rounded-xl bg-red-950/60 text-red-300"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}

              <form
                onSubmit={handleSaveCraft}
                className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3"
              >
                <h3 className="text-sm font-bold text-white">
                  {editingCraftId ? 'Edit Kayak / Craft' : 'Add Kayak & Safety Gear'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={kName}
                    onChange={(e) => setKName(e.target.value)}
                    placeholder="Boat Name / Model (e.g. P&H Cetus MV)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <select
                    value={kType}
                    onChange={(e) => setKType(e.target.value as CraftProfile['craftType'])}
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  >
                    <option value="sea_kayak">Sea Kayak</option>
                    <option value="sit_on_top">Sit-on-Top Kayak</option>
                    <option value="canoe">Open Canoe</option>
                    <option value="sup">Stand-Up Paddleboard (SUP)</option>
                    <option value="dinghy">Small Dinghy / Tender</option>
                  </select>
                  <input
                    type="text"
                    value={kHull}
                    onChange={(e) => setKHull(e.target.value)}
                    placeholder="Hull Colour (e.g. White)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={kDeck}
                    onChange={(e) => setKDeck(e.target.value)}
                    placeholder="Deck Colour (e.g. Bright Yellow)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={kPaddle}
                    onChange={(e) => setKPaddle(e.target.value)}
                    placeholder="Paddle Blades Colour (e.g. Orange)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={kGear}
                    onChange={(e) => setKGear(e.target.value)}
                    placeholder="Drysuit / Cag / PFD Colours (e.g. Red cag, Yellow PFD)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={kVhf}
                    onChange={(e) => setKVhf(e.target.value)}
                    placeholder="VHF Callsign / MMSI / PLB Hex ID"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                  <input
                    type="text"
                    value={kVehicle}
                    onChange={(e) => setKVehicle(e.target.value)}
                    placeholder="Vehicle Make, Colour & Reg (for slipway check)"
                    className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs"
                >
                  Save Kayak Profile
                </button>
              </form>
            </>
          )}

          {tab === 'account' && (
            <div className="space-y-5">
              <form
                onSubmit={handleSaveAccount}
                className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3"
              >
                <h3 className="text-sm font-bold text-white">Paddler & Native App Settings</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Your Name</label>
                    <input
                      type="text"
                      value={uName}
                      onChange={(e) => setUName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Your Phone (for +15m self-warning before contact alert)
                    </label>
                    <input
                      type="tel"
                      value={uPhone}
                      onChange={(e) => setUPhone(e.target.value)}
                      placeholder="+447..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Cloudflare Server URL (leave blank on Web; set full https://...workers.dev URL for Capacitor iOS/Android builds)
                  </label>
                  <input
                    type="text"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="https://kayakreport.your-subdomain.workers.dev"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 font-bold text-xs"
                >
                  Save Settings
                </button>
              </form>

              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-white">
                  Additional Launch Spots (Bendoran, Uisken & Fionnphort are built-in)
                </h3>
                {(me.user.customLocations || []).map((loc) => (
                  <div
                    key={loc.id}
                    className="flex items-center justify-between text-xs bg-slate-900 px-3 py-2 rounded-xl"
                  >
                    <span>
                      <strong>{loc.name}</strong> ({loc.lat}, {loc.lng})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const filtered = me.user.customLocations.filter(
                          (l) => l.id !== loc.id
                        );
                        await api.updatePreferences({ customLocations: filtered });
                        await onRefresh();
                      }}
                      className="text-red-400 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newSpotName}
                    onChange={(e) => setNewSpotName(e.target.value)}
                    placeholder="Spot Name (e.g. Kintra)"
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newSpotLat}
                    onChange={(e) => setNewSpotLat(e.target.value)}
                    placeholder="Lat (56.3422)"
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newSpotLng}
                    onChange={(e) => setNewSpotLng(e.target.value)}
                    placeholder="Lng (-6.3522)"
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddCustomSpot}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Custom Launch Spot
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
