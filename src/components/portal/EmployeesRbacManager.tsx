/**
 * @fileoverview Staff Directory, Dynamic RBAC Roles & Device/Session Security manager.
 * Enables administrators to pre-register/deactivate staff, create custom roles with
 * granular permission checkboxes (`PERMISSION_CATALOG`), trust/block devices, and
 * remotely revoke active staff sessions.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Laptop,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import type {
  RbacRoleRow,
  StaffMemberRow,
  UserDeviceRow,
  UserSessionRow,
} from '@/src/types/domain.ts';
import type { PermissionDefinition } from '@/src/config/rbac.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';

type SubTab = 'staff' | 'roles' | 'sessions';

export function EmployeesRbacManager({
  canManageEmployees,
  canManageRoles,
}: {
  canManageEmployees: boolean;
  canManageRoles: boolean;
}) {
  const [subTab, setSubTab] = useState<SubTab>('staff');
  const [staff, setStaff] = useState<StaffMemberRow[]>([]);
  const [roles, setRoles] = useState<RbacRoleRow[]>([]);
  const [permCatalog, setPermCatalog] = useState<PermissionDefinition[]>([]);
  const [sessions, setSessions] = useState<UserSessionRow[]>([]);
  const [devices, setDevices] = useState<UserDeviceRow[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Register Staff Form
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newJobTitle, setNewJobTitle] = useState('');
  const [newRoleSlug, setNewRoleSlug] = useState('receptionist');
  const [newTempPass, setNewTempPass] = useState('');
  const [saving, setSaving] = useState(false);

  // Custom Role Creator
  const [roleName, setRoleName] = useState('');
  const [roleSlug, setRoleSlug] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [rolePerms, setRolePerms] = useState<string[]>(['dashboard.view']);

  // Permission Editor
  const [selectedRoleSlug, setSelectedRoleSlug] = useState<string>('veterinarian');
  const [editingPerms, setEditingPerms] = useState<string[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, rRes, sessRes] = await Promise.all([
        authFetch('/api/admin/staff'),
        authFetch('/api/admin/roles'),
        authFetch('/api/auth/sessions'),
      ]);
      if (sRes.ok) {
        const d = (await sRes.json()) as { staff: StaffMemberRow[] };
        setStaff(d.staff);
      }
      if (rRes.ok) {
        const d = (await rRes.json()) as {
          roles: RbacRoleRow[];
          permissionCatalog: PermissionDefinition[];
        };
        setRoles(d.roles);
        setPermCatalog(d.permissionCatalog);
        const match = d.roles.find((r) => r.slug === selectedRoleSlug) ?? d.roles[0];
        if (match) {
          setSelectedRoleSlug(match.slug);
          setEditingPerms(match.permissions);
        }
      }
      if (sessRes.ok) {
        const d = (await sessRes.json()) as {
          currentDeviceId: string;
          sessions: UserSessionRow[];
          devices: UserDeviceRow[];
        };
        setCurrentDeviceId(d.currentDeviceId);
        setSessions(d.sessions);
        setDevices(d.devices);
      }
    } catch {
      setError('Unable to load staff, roles, or session records.');
    } finally {
      setLoading(false);
    }
  }, [selectedRoleSlug]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRegisterStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          email: newEmail.trim(),
          fullName: newName.trim(),
          phone: newPhone.trim(),
          jobTitle: newJobTitle.trim(),
          roleSlug: newRoleSlug,
          temporaryPassword: newTempPass || '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; notice?: string };
      if (!res.ok) {
        setError(data.error ?? 'Unable to register staff member.');
        return;
      }
      setNotice(data.notice ?? 'Staff member registered.');
      setNewEmail('');
      setNewName('');
      setNewPhone('');
      setNewJobTitle('');
      setNewTempPass('');
      await loadAll();
    } catch {
      setError('Network error registering staff.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStaff = async (
    id: number,
    patch: Partial<{ roleSlug: string; isActive: boolean }>,
  ) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/staff/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Unable to update staff account.');
        return;
      }
      setNotice('Staff account updated.');
      await loadAll();
    } catch {
      setError('Network error updating staff account.');
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/admin/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: roleName.trim(),
          slug: roleSlug.trim().toLowerCase(),
          description: roleDesc.trim(),
          isStaff: true,
          permissions: rolePerms,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not create role.');
        return;
      }
      setNotice(`Custom role "${roleName.trim()}" created.`);
      setRoleName('');
      setRoleSlug('');
      setRoleDesc('');
      setRolePerms(['dashboard.view']);
      await loadAll();
    } catch {
      setError('Network error creating role.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRolePermissions = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/roles/${encodeURIComponent(selectedRoleSlug)}`, {
        method: 'PATCH',
        body: JSON.stringify({ permissions: editingPerms }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Unable to save permissions.');
        return;
      }
      setNotice('Role permissions updated.');
      await loadAll();
    } catch {
      setError('Network error saving permissions.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (slug: string) => {
    setError(null);
    setNotice(null);
    const res = await authFetch(`/api/admin/roles/${encodeURIComponent(slug)}`, {
      method: 'DELETE',
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Unable to delete role.');
      return;
    }
    setNotice('Custom role deleted.');
    await loadAll();
  };

  const handleRevokeSession = async (id: number) => {
    const res = await authFetch(`/api/auth/sessions/${id}/revoke`, { method: 'POST' });
    if (res.ok) {
      setNotice('Session revoked.');
      await loadAll();
    }
  };

  const handleDeviceToggle = async (
    id: number,
    patch: Partial<{ isTrusted: boolean; isBlocked: boolean }>,
  ) => {
    const res = await authFetch(`/api/auth/devices/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setNotice('Device status updated.');
      await loadAll();
    }
  };

  const activeRoleObj = roles.find((r) => r.slug === selectedRoleSlug);
  const groupedPerms = permCatalog.reduce<Record<string, PermissionDefinition[]>>((acc, p) => {
    if (!acc[p.group]) acc[p.group] = [];
    acc[p.group].push(p);
    return acc;
  }, {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Employees, Roles & Access Control
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Register staff, activate or deactivate accounts, manage role-based permissions, and
            monitor active sessions and devices.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-1 border-b border-sage-200 pb-2">
        {[
          { id: 'staff' as const, label: `Staff Directory (${staff.length})`, icon: Users },
          { id: 'roles' as const, label: `Roles & Permissions (${roles.length})`, icon: Shield },
          { id: 'sessions' as const, label: `Sessions & Devices (${devices.length})`, icon: Laptop },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                subTab === tab.id ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Staff Directory */}
      {subTab === 'staff' && (
        <div className="space-y-6">
          {canManageEmployees && (
            <form
              onSubmit={(e) => void handleRegisterStaff(e)}
              className="rounded-lg border border-sage-200 bg-white p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-forest-800" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Register or Pre-Authorise Staff Account
                </h2>
              </div>
              <p className="text-xs text-ink-600">
                Leave temporary password empty for Google Sign-In pre-authorisation. New accounts
                never receive Administrator privileges unless explicitly selected.
              </p>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="st-name">Full name</Label>
                  <Input
                    id="st-name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                    placeholder="Staff full name"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="st-email">Email address</Label>
                  <Input
                    id="st-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    required
                    placeholder="staff@example.com"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="st-phone">Phone (optional)</Label>
                  <Input
                    id="st-phone"
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="+256 7XX XXX XXX"
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="st-role">Assigned role</Label>
                  <Select
                    id="st-role"
                    value={newRoleSlug}
                    onChange={(e) => setNewRoleSlug(e.target.value)}
                  >
                    {roles.map((r) => (
                      <option key={r.slug} value={r.slug}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="st-title">Job title (optional)</Label>
                  <Input
                    id="st-title"
                    value={newJobTitle}
                    onChange={(e) => setNewJobTitle(e.target.value)}
                    placeholder="e.g. Clinic Receptionist"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="st-pass">Temporary password (optional, min 8)</Label>
                  <Input
                    id="st-pass"
                    type="password"
                    minLength={8}
                    value={newTempPass}
                    onChange={(e) => setNewTempPass(e.target.value)}
                    placeholder="Optional for Google-only login"
                  />
                </div>
              </div>
              <Button type="submit" size="sm" disabled={saving}>
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Registering…' : 'Register Staff Member'}
              </Button>
            </form>
          )}

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-5 py-3">Name & Email</th>
                  <th className="px-5 py-3">Role Assignment</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Last Login</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {staff.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-ink-500">
                      No user accounts found.
                    </td>
                  </tr>
                ) : (
                  staff.map((member) => (
                    <tr key={member.id} className="hover:bg-sage-50/40">
                      <td className="px-5 py-3">
                        <p className="font-medium text-ink-900">
                          {member.fullName || 'Unnamed user'}
                          {member.uid.startsWith('pending:') ? (
                            <span className="ml-2 text-[10px] font-semibold text-gold-700">
                              Awaiting first sign-in
                            </span>
                          ) : null}
                        </p>
                        <p className="text-ink-500">{member.email}</p>
                        {member.jobTitle && <p className="text-[11px] text-ink-400">{member.jobTitle}</p>}
                      </td>
                      <td className="px-5 py-3">
                        {canManageEmployees ? (
                          <Select
                            aria-label={`Role for ${member.email}`}
                            value={member.roleSlug}
                            onChange={(e) =>
                              void handleUpdateStaff(member.id, { roleSlug: e.target.value })
                            }
                            className="h-8 text-xs min-w-[170px]"
                          >
                            {roles.map((r) => (
                              <option key={r.slug} value={r.slug}>
                                {r.name}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span>{member.roleName}</span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`font-semibold ${
                            member.isActive ? 'text-forest-800' : 'text-red-700'
                          }`}
                        >
                          {member.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-ink-500 tabular-nums">
                        {member.lastLoginAt
                          ? new Date(member.lastLoginAt).toLocaleString()
                          : 'Never'}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {canManageEmployees && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void handleUpdateStaff(member.id, { isActive: !member.isActive })
                            }
                          >
                            {member.isActive ? 'Deactivate' : 'Activate'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Roles & Permissions */}
      {subTab === 'roles' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-lg border border-sage-200 bg-white divide-y divide-sage-100">
              {roles.map((r) => (
                <button
                  key={r.slug}
                  type="button"
                  onClick={() => {
                    setSelectedRoleSlug(r.slug);
                    setEditingPerms(r.permissions);
                  }}
                  className={`flex w-full items-start justify-between gap-2 px-4 py-3 text-left text-xs transition-colors ${
                    selectedRoleSlug === r.slug ? 'bg-sage-100 text-forest-900' : 'hover:bg-sage-50'
                  }`}
                >
                  <div>
                    <p className="font-semibold text-ink-900">{r.name}</p>
                    <p className="mt-0.5 text-[11px] text-ink-500 line-clamp-2">{r.description}</p>
                  </div>
                  <span className="font-mono text-[11px] text-ink-500 shrink-0 tabular-nums">
                    {r.slug === 'admin' ? 'All' : r.permissions.length}
                  </span>
                </button>
              ))}
            </div>

            {canManageRoles && (
              <form
                onSubmit={(e) => void handleCreateRole(e)}
                className="rounded-lg border border-sage-200 bg-white p-4 space-y-3"
              >
                <h3 className="font-display text-sm font-semibold text-ink-900">
                  Create Custom Role
                </h3>
                <div className="space-y-1">
                  <Label htmlFor="rl-name">Role name</Label>
                  <Input
                    id="rl-name"
                    value={roleName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRoleName(val);
                      if (!roleSlug) {
                        setRoleSlug(val.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
                      }
                    }}
                    required
                    placeholder="e.g. Lab Technician"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rl-slug">Slug</Label>
                  <Input
                    id="rl-slug"
                    value={roleSlug}
                    onChange={(e) => setRoleSlug(e.target.value)}
                    required
                    className="font-mono text-xs"
                    placeholder="lab_technician"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rl-desc">Description</Label>
                  <Input
                    id="rl-desc"
                    value={roleDesc}
                    onChange={(e) => setRoleDesc(e.target.value)}
                    placeholder="Short responsibility summary"
                  />
                </div>
                <Button type="submit" size="sm" className="w-full" disabled={saving}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Create Role
                </Button>
              </form>
            )}
          </div>

          <div className="lg:col-span-8">
            {activeRoleObj && (
              <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sage-100 pb-4">
                  <div>
                    <h2 className="font-display text-lg font-bold text-ink-900">
                      {activeRoleObj.name} Permissions
                    </h2>
                    <p className="text-xs text-ink-500">{activeRoleObj.description}</p>
                  </div>
                  <div className="flex gap-2">
                    {!activeRoleObj.isSystem && canManageRoles && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDeleteRole(activeRoleObj.slug)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete
                      </Button>
                    )}
                    {activeRoleObj.slug !== 'admin' && canManageRoles && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={saving}
                        onClick={() => void handleSaveRolePermissions()}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Save Permissions
                      </Button>
                    )}
                  </div>
                </div>

                {activeRoleObj.slug === 'admin' && (
                  <p className="text-xs text-forest-800 bg-sage-50 rounded-md px-3 py-2 border border-sage-200">
                    The Administrator role always retains full system permissions.
                  </p>
                )}

                <div className="space-y-5">
                  {Object.entries(groupedPerms).map(([group, defs]) => (
                    <div key={group}>
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-forest-800 mb-2">
                        {group}
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {defs.map((p) => {
                          const checked =
                            activeRoleObj.slug === 'admin' || editingPerms.includes(p.key);
                          const disabled = activeRoleObj.slug === 'admin' || !canManageRoles;
                          return (
                            <label
                              key={p.key}
                              className="flex items-center gap-2 rounded-md border border-sage-100 px-3 py-2 text-xs text-ink-800 cursor-pointer hover:bg-sage-50"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={disabled}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setEditingPerms((prev) => Array.from(new Set([...prev, p.key])));
                                  } else {
                                    setEditingPerms((prev) => prev.filter((k) => k !== p.key));
                                  }
                                }}
                                className="h-3.5 w-3.5 rounded border-sage-300 text-forest-800"
                              />
                              <span>{p.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sessions & Devices */}
      {subTab === 'sessions' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <div className="border-b border-sage-200 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-ink-900">
                Registered Devices
              </h2>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-100 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-5 py-3">Device</th>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Last Seen</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {devices.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-ink-500">
                      No devices recorded yet.
                    </td>
                  </tr>
                ) : (
                  devices.map((dev) => (
                    <tr key={dev.id}>
                      <td className="px-5 py-3">
                        <p className="font-medium text-ink-900">
                          {dev.deviceLabel}
                          {dev.deviceId === currentDeviceId ? (
                            <span className="ml-2 text-[10px] font-semibold text-forest-800">
                              This device
                            </span>
                          ) : null}
                        </p>
                        <p className="font-mono text-[11px] text-ink-500">{dev.deviceId}</p>
                      </td>
                      <td className="px-5 py-3 text-ink-700">{dev.userEmail || dev.userName}</td>
                      <td className="px-5 py-3">
                        <span
                          className={`font-semibold ${
                            dev.isBlocked
                              ? 'text-red-700'
                              : dev.isTrusted
                                ? 'text-forest-800'
                                : 'text-ink-600'
                          }`}
                        >
                          {dev.isBlocked ? 'Blocked' : dev.isTrusted ? 'Trusted' : 'Standard'}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-ink-500 tabular-nums">
                        {new Date(dev.lastSeenAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3 text-right space-x-2">
                        {canManageRoles && (
                          <>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                void handleDeviceToggle(dev.id, { isTrusted: !dev.isTrusted })
                              }
                            >
                              {dev.isTrusted ? 'Untrust' : 'Trust'}
                            </Button>
                            {dev.deviceId !== currentDeviceId && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  void handleDeviceToggle(dev.id, { isBlocked: !dev.isBlocked })
                                }
                              >
                                {dev.isBlocked ? 'Unblock' : 'Block'}
                              </Button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <div className="border-b border-sage-200 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-ink-900">
                Active & Recent Sessions
              </h2>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-100 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Device</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Last Activity</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-ink-500">
                      No sessions tracked yet.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-5 py-3 text-ink-900">{s.userEmail || s.userName}</td>
                      <td className="px-5 py-3 text-ink-700">{s.deviceLabel}</td>
                      <td className="px-5 py-3">
                        <span
                          className={`font-semibold ${
                            s.isRevoked ? 'text-ink-400' : 'text-forest-800'
                          }`}
                        >
                          {s.isRevoked ? 'Revoked' : 'Active'}
                        </span>
                      </td>
                      <td className="px-5 py-3 font-mono text-ink-500 tabular-nums">
                        {new Date(s.lastSeenAt).toLocaleString()}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {!s.isRevoked && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleRevokeSession(s.id)}
                          >
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </div>
  );
}
