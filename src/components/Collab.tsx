import { useCallback, useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Modal } from "./Dialogs";
import { Button, Disclosure, Field, inputClass, Select, TextInput } from "./controls";
import type { Collab } from "../lib/collab/useCollab";
import { useStore } from "../lib/collab/useCollab";
import type { InviteLink, Invitation, ProjectDetail, ProjectSummary } from "../lib/collab/client";
import { api, CollabError, DEFAULT_SERVER, getAccountState, inviteUrl, normalizeServer } from "../lib/collab/client";
import type { CommentThread, Peer, PublicUser } from "../lib/collab/protocol";
import { MIN_PASSWORD, PROFILE_COLORS, canEdit } from "../lib/collab/protocol";
import type { ActivityItem, SessionInfo } from "../lib/collab/session";
import { formatDate } from "../i18n/format";
import { ago, linkToken, peopleOf, roleLabel, when } from "../lib/collab/present";
import { tr } from "../i18n";

/* ------------------------------------------------------------------ small pieces */

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase() ?? "")
    .join("") || "?";

/** A person: their initials on their colour. */
export const Avatar = ({ user, size = 22, title, ring }: { user: PublicUser; size?: number; title?: string; ring?: boolean }) => (
  <span
    aria-hidden={title ? undefined : true}
    title={title}
    className="inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white"
    style={{
      width: size,
      height: size,
      fontSize: Math.max(9, Math.round(size * 0.42)),
      background: user.color,
      boxShadow: ring ? `0 0 0 2px var(--surface), 0 0 0 3.5px ${user.color}` : "0 0 0 2px var(--surface)",
    }}
  >
    {initials(user.name)}
  </span>
);

const PasswordInput = ({ label, value, onChange, autoComplete, hint }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; hint?: string }) => (
  <Field label={label} hint={hint}>
    {(props) => <input {...props} type="password" autoComplete={autoComplete} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)} />}
  </Field>
);

const EmailInput = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <Field label={label}>
    {(props) => <input {...props} type="email" autoComplete="email" spellCheck={false} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)} />}
  </Field>
);

const ErrorText = ({ error }: { error: string | null }) =>
  error ? (
    <p role="alert" className="text-[11px] font-medium leading-snug text-[var(--danger)]">
      {error}
    </p>
  ) : null;

const sectionHeading = "text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--text-faint)]";
const errorOf = (e: unknown) => (e instanceof CollabError ? e.message : tr("collab.errors.server"));

/** Run `fn`, keeping track of whether it is running and what went wrong. */
const useAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorOf(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
};

/* ------------------------------------------------------------------ signing in, registering, the profile */

export type AccountMode = "signIn" | "register" | "profile";

/**
 * Sign in, create an account, or — signed in — see and change your profile:
 * your name and colour (what collaborators see beside your pointer), your
 * password, signing out here or everywhere, and deleting the account.
 */
export const AccountDialog = ({ mode: initialMode, onClose, notify }: { mode: AccountMode; onClose: () => void; notify: (tone: "info" | "error", message: string) => void }) => {
  const account = getAccountState();
  const [mode, setMode] = useState<AccountMode>(account.user ? "profile" : initialMode === "profile" ? "signIn" : initialMode);
  const [server, setServer] = useState(account.server);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();

  const submit = async () => {
    const at = normalizeServer(server);
    const user = await action.run(() => (mode === "register" ? api.register(at, email, name, password) : api.login(at, email, password)));
    if (!user) return;
    notify("info", mode === "register" ? tr("collab.account.welcomeName", { name: user.name }) : tr("collab.account.signedInAs", { name: user.name }));
    onClose();
  };

  if (mode === "profile" && account.user) return <ProfileDialog onClose={onClose} notify={notify} />;

  const register = mode === "register";
  return (
    <Modal title={register ? tr("collab.account.createAnAccount") : tr("collab.account.signIn")} onClose={onClose} width="25rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-[11px] leading-snug text-[var(--text-dim)]">{register ? tr("collab.account.registerAbout") : tr("collab.account.signInAbout")}</p>
        {register && <TextInput label={tr("collab.account.yourName")} value={name} onChange={setName} />}
        <EmailInput label={tr("collab.account.email")} value={email} onChange={setEmail} />
        <PasswordInput
          label={tr("collab.account.password")}
          value={password}
          onChange={setPassword}
          autoComplete={register ? "new-password" : "current-password"}
          hint={register ? tr("collab.account.atLeastCountCharacters", { count: MIN_PASSWORD }) : undefined}
        />
        <Disclosure label={tr("collab.account.server")} defaultOpen={server !== DEFAULT_SERVER}>
          <TextInput label={tr("collab.account.serverAddress")} value={server} onChange={setServer} hint={tr("collab.account.serverHint", { address: DEFAULT_SERVER })} />
        </Disclosure>
        <ErrorText error={action.error} />
        <div className="mt-1 flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-[11px] font-medium text-[var(--accent)] hover:underline"
            onClick={() => {
              action.setError(null);
              setMode(register ? "signIn" : "register");
            }}
          >
            {register ? tr("collab.account.haveAnAccountSignIn") : tr("collab.account.newHereCreateAnAccount")}
          </button>
          <div className="flex gap-2">
            <Button onClick={onClose}>{tr("common.cancel")}</Button>
            <Button type="submit" variant="primary" disabled={action.busy || !email || !password || (register && !name.trim())}>
              {action.busy ? tr("collab.working") : register ? tr("collab.account.createAccount") : tr("collab.account.signIn")}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};

const ProfileDialog = ({ onClose, notify }: { onClose: () => void; notify: (tone: "info" | "error", message: string) => void }) => {
  const user = getAccountState().user;
  const [name, setName] = useState(user?.name ?? "");
  const [color, setColor] = useState(user?.color ?? PROFILE_COLORS[0]);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [deleting, setDeleting] = useState("");
  const profile = useAction();
  const password = useAction();
  const danger = useAction();
  const colorsId = useId();
  if (!user) return null;
  const changed = name.trim() !== user.name || color !== user.color;

  return (
    <Modal title={tr("collab.account.yourProfile")} onClose={onClose} width="27rem">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar user={{ ...user, name: name || user.name, color }} size={40} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-[var(--text)]">{user.name}</div>
            <div className="truncate text-[11px] text-[var(--text-dim)]">{user.email}</div>
            <div className="text-[10.5px] text-[var(--text-faint)]">{tr("collab.account.memberSince", { date: formatDate(new Date(user.createdAt), { year: true }) })}</div>
          </div>
        </div>

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void profile.run(async () => {
              await api.updateProfile({ name, color });
              notify("info", tr("collab.account.profileSaved"));
            });
          }}
        >
          <TextInput label={tr("collab.account.yourName")} value={name} onChange={setName} hint={tr("collab.account.nameHint")} />
          <div className="flex flex-col gap-1.5">
            <span id={colorsId} className="text-[11px] font-medium text-[var(--text-dim)]">
              {tr("collab.account.yourColour")}
            </span>
            <div role="radiogroup" aria-labelledby={colorsId} className="flex flex-wrap gap-1.5">
              {PROFILE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c}
                  onClick={() => setColor(c)}
                  className="h-6 w-6 rounded-full transition-transform hover:scale-110"
                  style={{ background: c, boxShadow: color === c ? `0 0 0 2px var(--surface), 0 0 0 4px ${c}` : undefined }}
                />
              ))}
            </div>
          </div>
          <ErrorText error={profile.error} />
          <div>
            <Button type="submit" variant="primary" disabled={!changed || profile.busy || !name.trim()}>
              {tr("collab.account.saveProfile")}
            </Button>
          </div>
        </form>

        <Disclosure label={tr("collab.account.changePassword")}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void password.run(async () => {
                await api.changePassword(current, next);
                setCurrent("");
                setNext("");
                notify("info", tr("collab.account.passwordChanged"));
              });
            }}
          >
            <PasswordInput label={tr("collab.account.currentPassword")} value={current} onChange={setCurrent} autoComplete="current-password" />
            <PasswordInput label={tr("collab.account.newPassword")} value={next} onChange={setNext} autoComplete="new-password" hint={tr("collab.account.newPasswordHint", { count: MIN_PASSWORD })} />
            <ErrorText error={password.error} />
            <div>
              <Button type="submit" disabled={password.busy || !current || next.length < MIN_PASSWORD}>
                {tr("collab.account.changePassword")}
              </Button>
            </div>
          </form>
        </Disclosure>

        <Disclosure label={tr("collab.account.deleteAccount")}>
          <div className="flex flex-col gap-3">
            <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("collab.account.deleteAccountAbout")}</p>
            <PasswordInput label={tr("collab.account.passwordToConfirm")} value={deleting} onChange={setDeleting} autoComplete="current-password" />
            <ErrorText error={danger.error} />
            <div>
              <Button
                variant="danger"
                disabled={!deleting || danger.busy}
                onClick={() =>
                  void danger.run(async () => {
                    await api.deleteAccount(deleting);
                    notify("info", tr("collab.account.accountDeleted"));
                    onClose();
                  })
                }
              >
                {tr("collab.account.deleteMyAccount")}
              </Button>
            </div>
          </div>
        </Disclosure>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          <div className="flex gap-2">
            <Button
              onClick={() =>
                void danger.run(async () => {
                  await api.logout();
                  notify("info", tr("collab.account.signedOut"));
                  onClose();
                })
              }
            >
              {tr("collab.account.signOut")}
            </Button>
            <Button
              variant="ghost"
              title={tr("collab.account.signOutEverywhereHint")}
              onClick={() =>
                void danger.run(async () => {
                  await api.logoutEverywhere();
                  notify("info", tr("collab.account.signedOutEverywhere"));
                  onClose();
                })
              }
            >
              {tr("collab.account.signOutEverywhere")}
            </Button>
          </div>
          <Button variant="primary" onClick={onClose}>
            {tr("collab.done")}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

/* ------------------------------------------------------------------ the projects */

/**
 * File ▸ Shared projects… — the shared projects this account is in, the
 * invitations waiting for it, sharing the design that is open, and joining
 * with a link someone sent.
 */
export const ProjectsDialog = ({ collab, currentName, onClose, notify }: { collab: Collab; currentName: string; onClose: () => void; notify: (tone: "info" | "error", message: string) => void }) => {
  const [list, setList] = useState<{ projects: ProjectSummary[]; invitations: Invitation[] } | null>(null);
  const [name, setName] = useState(currentName);
  const [link, setLink] = useState("");
  const load = useAction();
  const share = useAction();
  const joining = useAction();

  const refresh = useCallback(() => void load.run(async () => setList(await api.projects())), [load]);
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openId = collab.live ? collab.info?.projectId : null;
  const open = (id: string) => {
    collab.openProject(id);
    onClose();
  };

  return (
    <Modal title={tr("collab.projects.sharedProjects")} onClose={onClose} width="38rem">
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <h3 className={sectionHeading}>{tr("collab.projects.shareTheOpenDesign")}</h3>
          <p className="text-[11px] leading-snug text-[var(--text-dim)]">{tr("collab.projects.shareAbout")}</p>
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void share.run(async () => {
                await collab.shareCurrent(name.trim());
                onClose();
              });
            }}
          >
            <div className="min-w-0 flex-1">
              <TextInput label={tr("collab.projects.projectName")} value={name} onChange={setName} />
            </div>
            <Button type="submit" variant="primary" disabled={!name.trim() || share.busy}>
              {share.busy ? tr("collab.working") : tr("collab.projects.shareIt")}
            </Button>
          </form>
          <ErrorText error={share.error} />
        </section>

        {list && list.invitations.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <h3 className={sectionHeading}>{tr("collab.projects.invitations")}</h3>
            <ul aria-label={tr("collab.projects.invitations")} className="flex flex-col gap-1.5">
              {list.invitations.map((i) => (
                <li key={i.id} className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] px-2.5 py-2">
                  <Avatar user={i.from} />
                  <div className="min-w-0 flex-1 text-[11px] leading-snug text-[var(--text)]">
                    {tr("collab.projects.nameInvitesYouToProject", { name: i.from.name, project: i.project.name, role: roleLabel(i.role).toLowerCase() })}
                  </div>
                  <Button
                    onClick={() =>
                      void load.run(async () => {
                        await api.declineInvite(i.id);
                        setList(await api.projects());
                      })
                    }
                  >
                    {tr("collab.projects.decline")}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() =>
                      void load.run(async () => {
                        const { project } = await api.acceptInvite(i.id);
                        notify("info", tr("collab.projects.youJoinedName", { name: project.name }));
                        open(project.id);
                      })
                    }
                  >
                    {tr("collab.projects.accept")}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="flex flex-col gap-1.5">
          <h3 className={sectionHeading}>{tr("collab.projects.yourProjects")}</h3>
          {!list ? (
            <p className="text-[11px] text-[var(--text-dim)]">{load.busy ? tr("collab.loading") : ""}</p>
          ) : list.projects.length === 0 ? (
            <p className="text-[11px] text-[var(--text-dim)]">{tr("collab.projects.noProjectsYet")}</p>
          ) : (
            <ul aria-label={tr("collab.projects.yourProjects")} className="flex max-h-64 flex-col gap-1 overflow-y-auto">
              {list.projects.map((p) => (
                <li key={p.id} className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5">
                  {p.owner && <Avatar user={p.owner} title={tr("collab.projects.ownedByName", { name: p.owner.name })} />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium text-[var(--text)]">{p.name}</div>
                    <div className="truncate text-[10.5px] text-[var(--text-faint)]">
                      {tr("collab.projects.roleMembersUpdated", { role: roleLabel(p.role), count: p.members ?? 1, updated: when(p.updatedAt) })}
                    </div>
                  </div>
                  {openId === p.id ? (
                    <span className="text-[11px] font-medium text-[var(--accent)]">{tr("collab.projects.open")}</span>
                  ) : (
                    <Button onClick={() => open(p.id)}>{tr("collab.projects.openIt")}</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <ErrorText error={load.error} />
        </section>

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const token = linkToken(link);
            if (!token) return joining.setError(tr("collab.errors.linkInvalid"));
            void joining.run(async () => {
              await collab.join(token);
              onClose();
            });
          }}
        >
          <div className="min-w-0 flex-1">
            <TextInput label={tr("collab.projects.joinWithALink")} value={link} onChange={setLink} placeholder={tr("collab.projects.pasteTheLink")} />
          </div>
          <Button type="submit" disabled={!link.trim() || joining.busy}>
            {tr("collab.projects.join")}
          </Button>
        </form>
        <ErrorText error={joining.error} />
      </div>
      <div className="mt-4 flex justify-end">
        <Button variant="primary" onClick={onClose}>
          {tr("collab.done")}
        </Button>
      </div>
    </Modal>
  );
};

/* ------------------------------------------------------------------ sharing the open project */

const linkExpiry = (l: InviteLink) => (l.expiresAt ? tr("collab.share.expiresWhen", { when: when(l.expiresAt) }) : tr("collab.share.neverExpires"));

/**
 * Share… — who is in the open project and as what; inviting people, by
 * their account's address or with a link; renaming, leaving, deleting.
 * Only the owner changes who is in it.
 */
export const ShareDialog = ({ collab, onClose, notify }: { collab: Collab; onClose: () => void; notify: (tone: "info" | "error", message: string) => void }) => {
  const projectId = collab.info?.projectId ?? "";
  const me = collab.account.user;
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("editor");
  const [linkRole, setLinkRole] = useState<"editor" | "viewer">("viewer");
  const [linkDays, setLinkDays] = useState<string>("7");
  const [madeLink, setMadeLink] = useState<string | null>(null);
  const [rename, setRename] = useState<string | null>(null);
  const action = useAction();

  const refresh = useCallback(async () => setDetail(await api.project(projectId)), [projectId]);
  useEffect(() => {
    void action.run(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const owner = detail?.project.role === "owner";
  const editor = canEdit(detail?.project.role);
  const name = rename ?? detail?.project.name ?? "";

  return (
    <Modal title={tr("collab.share.shareName", { name: detail?.project.name ?? collab.info?.project?.name ?? "" })} onClose={onClose} width="36rem">
      <div className="flex flex-col gap-4">
        {!detail ? (
          <p className="text-[11px] text-[var(--text-dim)]">{action.busy ? tr("collab.loading") : ""}</p>
        ) : (
          <>
            <section className="flex flex-col gap-1.5">
              <h3 className={sectionHeading}>{tr("collab.share.peopleCount", { count: detail.members.length })}</h3>
              <ul aria-label={tr("collab.share.members")} className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {detail.members.map((m) => (
                  <li key={m.user.id} className="flex items-center gap-2 rounded-[var(--radius)] px-1.5 py-1 hover:bg-[var(--surface-2)]">
                    <Avatar user={m.user} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] text-[var(--text)]">
                        {m.user.name}
                        {m.user.id === me?.id && <span className="text-[var(--text-faint)]"> {tr("collab.share.you")}</span>}
                      </div>
                      {m.user.email && <div className="truncate text-[10.5px] text-[var(--text-faint)]">{m.user.email}</div>}
                    </div>
                    {owner && m.role !== "owner" ? (
                      <>
                        <select
                          aria-label={tr("collab.share.roleOfName", { name: m.user.name })}
                          className={`${inputClass} w-auto py-1`}
                          value={m.role}
                          onChange={(e) =>
                            void action.run(async () => {
                              await api.setRole(projectId, m.user.id, e.target.value as "editor" | "viewer");
                              await refresh();
                            })
                          }
                        >
                          <option value="editor">{tr("collab.roles.canEdit")}</option>
                          <option value="viewer">{tr("collab.roles.canView")}</option>
                        </select>
                        <Button
                          variant="danger"
                          title={tr("collab.share.removeName", { name: m.user.name })}
                          onClick={() => {
                            if (!window.confirm(tr("collab.share.removeNameConfirm", { name: m.user.name }))) return;
                            void action.run(async () => {
                              await api.removeMember(projectId, m.user.id);
                              await refresh();
                            });
                          }}
                        >
                          {tr("common.remove")}
                        </Button>
                      </>
                    ) : (
                      <span className="text-[11px] text-[var(--text-dim)]">{roleLabel(m.role)}</span>
                    )}
                  </li>
                ))}
                {(detail.invites ?? []).map((i) => (
                  <li key={i.id} className="flex items-center gap-2 rounded-[var(--radius)] px-1.5 py-1 opacity-75">
                    <Avatar user={i.user} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] text-[var(--text)]">{i.user.name}</div>
                      <div className="truncate text-[10.5px] text-[var(--text-faint)]">{tr("collab.share.invitedAsRole", { email: i.user.email, role: roleLabel(i.role).toLowerCase() })}</div>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void action.run(async () => {
                          await api.revokeInvite(projectId, i.id);
                          await refresh();
                        })
                      }
                    >
                      {tr("collab.share.cancelInvite")}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>

            {owner && (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action.run(async () => {
                    const { invite } = await api.invite(projectId, email, inviteRole);
                    setEmail("");
                    notify("info", tr("collab.share.invitedName", { name: invite.user.name }));
                    await refresh();
                  });
                }}
              >
                <div className="min-w-0 flex-1">
                  <EmailInput label={tr("collab.share.inviteByEmail")} value={email} onChange={setEmail} />
                </div>
                <div className="w-32">
                  <Select
                    label={tr("collab.share.as")}
                    value={inviteRole}
                    options={[
                      { label: tr("collab.roles.canEdit"), value: "editor" },
                      { label: tr("collab.roles.canView"), value: "viewer" },
                    ]}
                    onChange={setInviteRole}
                  />
                </div>
                <Button type="submit" variant="primary" disabled={!email.trim() || action.busy}>
                  {tr("collab.share.invite")}
                </Button>
              </form>
            )}
            {owner && <p className="-mt-2 text-[10.5px] leading-snug text-[var(--text-faint)]">{tr("collab.share.inviteHint")}</p>}

            {owner && (
              <section className="flex flex-col gap-2">
                <h3 className={sectionHeading}>{tr("collab.share.inviteLinks")}</h3>
                <div className="flex items-end gap-2">
                  <div className="w-32">
                    <Select
                      label={tr("collab.share.anyoneWithTheLink")}
                      value={linkRole}
                      options={[
                        { label: tr("collab.roles.canEdit"), value: "editor" },
                        { label: tr("collab.roles.canView"), value: "viewer" },
                      ]}
                      onChange={setLinkRole}
                    />
                  </div>
                  <div className="w-32">
                    <Select
                      label={tr("collab.share.for")}
                      value={linkDays}
                      options={[
                        { label: tr("collab.share.days", { count: 1 }), value: "1" },
                        { label: tr("collab.share.days", { count: 7 }), value: "7" },
                        { label: tr("collab.share.days", { count: 30 }), value: "30" },
                        { label: tr("collab.share.noLimit"), value: "0" },
                      ]}
                      onChange={setLinkDays}
                    />
                  </div>
                  <Button
                    onClick={() =>
                      void action.run(async () => {
                        const { token } = await api.createLink(projectId, linkRole, Number(linkDays) || null);
                        setMadeLink(inviteUrl(token));
                        await refresh();
                      })
                    }
                  >
                    {tr("collab.share.createLink")}
                  </Button>
                </div>
                {madeLink && (
                  <div className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] p-2">
                    <input readOnly aria-label={tr("collab.share.theLink")} className={`${inputClass} font-mono text-[11px]`} value={madeLink} onFocus={(e) => e.target.select()} />
                    <Button
                      onClick={() => {
                        void navigator.clipboard?.writeText(madeLink).then(
                          () => notify("info", tr("collab.share.linkCopied")),
                          () => undefined
                        );
                      }}
                    >
                      {tr("collab.share.copy")}
                    </Button>
                  </div>
                )}
                {madeLink && <p className="-mt-1 text-[10.5px] leading-snug text-[var(--text-faint)]">{tr("collab.share.linkShownOnce")}</p>}
                {(detail.links ?? []).length > 0 && (
                  <ul aria-label={tr("collab.share.inviteLinks")} className="flex flex-col gap-1">
                    {(detail.links ?? []).map((l) => (
                      <li key={l.id} className="flex items-center gap-2 text-[11px] text-[var(--text-dim)]">
                        <span className="min-w-0 flex-1 truncate">{tr("collab.share.linkSummary", { role: roleLabel(l.role), created: when(l.createdAt), expiry: linkExpiry(l) })}</span>
                        <Button
                          variant="ghost"
                          onClick={() =>
                            void action.run(async () => {
                              await api.revokeLink(projectId, l.id);
                              await refresh();
                            })
                          }
                        >
                          {tr("collab.share.revoke")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {editor && (
              <form
                className="flex items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void action.run(async () => {
                    await api.renameProject(projectId, name);
                    setRename(null);
                    await refresh();
                  });
                }}
              >
                <div className="min-w-0 flex-1">
                  <TextInput label={tr("collab.projects.projectName")} value={name} onChange={setRename} />
                </div>
                <Button type="submit" disabled={rename === null || !name.trim() || action.busy}>
                  {tr("collab.share.rename")}
                </Button>
              </form>
            )}
          </>
        )}
        <ErrorText error={action.error} />
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="flex gap-2">
          {detail && !owner && (
            <Button
              variant="danger"
              onClick={() => {
                if (!me || !window.confirm(tr("collab.share.leaveConfirm", { name: detail.project.name }))) return;
                void action.run(async () => {
                  await api.removeMember(projectId, me.id);
                  onClose();
                });
              }}
            >
              {tr("collab.share.leaveProject")}
            </Button>
          )}
          {owner && (
            <Button
              variant="danger"
              onClick={() => {
                if (!window.confirm(tr("collab.share.deleteConfirm", { name: detail?.project.name ?? "" }))) return;
                void action.run(async () => {
                  await api.deleteProject(projectId);
                  onClose();
                });
              }}
            >
              {tr("collab.share.deleteProject")}
            </Button>
          )}
          <Button
            onClick={() => {
              collab.leave();
              onClose();
            }}
          >
            {tr("collab.share.closeProject")}
          </Button>
        </div>
        <Button variant="primary" onClick={onClose}>
          {tr("collab.done")}
        </Button>
      </div>
    </Modal>
  );
};

/* ------------------------------------------------------------------ the header */

const STATUS_COLOR: Record<SessionInfo["status"], string> = { connecting: "#d6a50f", live: "#30a46c", reconnecting: "#f76b15", ended: "#5b7083" };

/**
 * In the header: Sign in — or, signed in, your avatar; with a shared project
 * open, its name and how the connection is, everyone else who has it open
 * (click one to go to the design they're on), and Share.
 */
export const CollabHeader = ({
  collab,
  designName,
  onSignIn,
  onProfile,
  onProjects,
  onShare,
  onGoToPeer,
}: {
  collab: Collab;
  designName: (id: string | null) => string;
  onSignIn: () => void;
  onProfile: () => void;
  onProjects: () => void;
  onShare: () => void;
  onGoToPeer: (peer: Peer) => void;
}) => {
  const peers = useStore(collab.session?.peers, []);
  const me = collab.account.user;
  const people = useMemo(() => peopleOf(peers, me?.id), [peers, me?.id]);
  if (!me) {
    return (
      <Button variant="ghost" onClick={onSignIn} title={tr("collab.header.signInToCollaborate")}>
        {tr("collab.header.signIn")}
      </Button>
    );
  }
  const info = collab.info;
  const live = collab.live && info;
  return (
    <div className="flex items-center gap-2" data-testid="collab-header">
      {live && (
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--text-dim)]" title={info.status === "live" ? tr("collab.header.connected") : tr("collab.header.reconnecting")}>
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[info.status] }} />
          <span className="max-w-[10rem] truncate font-medium text-[var(--text)]" data-testid="collab-project">
            {info.project?.name ?? ""}
          </span>
          {info.status !== "live" && <span data-testid="collab-status">{info.status === "reconnecting" ? tr("collab.header.reconnecting") : tr("collab.header.connecting")}</span>}
          {info.role === "viewer" && (
            <span className="rounded-full bg-[var(--surface-3)] px-1.5 py-px text-[10px] font-semibold text-[var(--text-dim)]" data-testid="collab-view-only">
              {tr("collab.header.viewOnly")}
            </span>
          )}
        </span>
      )}
      {live && people.length > 0 && (
        <div role="group" aria-label={tr("collab.header.peopleHere")} className="flex items-center -space-x-1.5">
          {people.slice(0, 5).map((p) => (
            <button
              key={p.user.id}
              type="button"
              aria-label={tr("collab.header.goToNameOnDesign", { name: p.user.name, design: designName(p.presence.designId) })}
              title={tr("collab.header.nameOnDesign", { name: p.user.name, design: designName(p.presence.designId), role: roleLabel(p.role) })}
              onClick={() => onGoToPeer(p)}
              className="rounded-full transition-transform hover:z-10 hover:scale-110"
            >
              <Avatar user={p.user} size={24} />
            </button>
          ))}
          {people.length > 5 && <span className="pl-2 text-[11px] text-[var(--text-dim)]">+{people.length - 5}</span>}
        </div>
      )}
      <Button variant={live ? "default" : "ghost"} onClick={live ? onShare : onProjects} title={live ? tr("collab.header.shareHint") : tr("collab.header.sharedProjectsHint")}>
        {live ? tr("collab.header.share") : tr("collab.header.sharedProjects")}
      </Button>
      <button type="button" aria-label={tr("collab.header.yourProfileName", { name: me.name })} title={tr("collab.header.yourProfileName", { name: me.name })} onClick={onProfile} className="rounded-full">
        <Avatar user={me} size={24} />
      </button>
    </div>
  );
};

/* ------------------------------------------------------------------ the panel */

const activityText = (a: ActivityItem): string => {
  const target = a.target || tr("collab.activity.aLayer");
  const what = a.count > 1 ? tr("collab.activity.countLayers", { count: a.count }) : target;
  switch (a.kind) {
    case "added":
      return tr("collab.activity.added", { what });
    case "deleted":
      return tr("collab.activity.deleted", { what });
    case "moved":
      return tr("collab.activity.moved", { what });
    case "resized":
      return tr("collab.activity.resized", { what });
    case "edited-text":
      return tr("collab.activity.editedText", { what });
    case "reordered":
      return tr("collab.activity.reordered", { design: a.target || tr("collab.activity.aDesign") });
    case "added-design":
      return tr("collab.activity.addedDesign", { design: a.target || tr("collab.activity.aDesign") });
    case "deleted-design":
      return tr("collab.activity.deletedDesign", { design: a.target || tr("collab.activity.aDesign") });
    case "changed-design":
      return tr("collab.activity.changedDesign", { design: a.target || tr("collab.activity.aDesign") });
    case "print":
      return tr("collab.activity.print");
    default:
      return tr("collab.activity.changed", { what });
  }
};

type PanelTab = "people" | "activity" | "comments";

/**
 * Window ▸ Collaboration: who is here and where, what they have been doing,
 * and the comments — open or resolved, each a click away from its place.
 */
export const CollabPanel = ({
  collab,
  designName,
  onGoTo,
  onGoToPeer,
  onOpenThread,
  onProjects,
  onSignIn,
}: {
  collab: Collab;
  designName: (id: string | null) => string;
  onGoTo: (designId: string | null, elementIds: string[]) => void;
  onGoToPeer: (peer: Peer) => void;
  onOpenThread: (thread: CommentThread) => void;
  onProjects: () => void;
  onSignIn: () => void;
}) => {
  const [tab, setTab] = useState<PanelTab>("people");
  const [show, setShow] = useState<"open" | "resolved">("open");
  const peers = useStore(collab.session?.peers, []);
  const activity = useStore(collab.session?.activity, []);
  const threads = useStore(collab.session?.threads, []);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const me = collab.account.user;

  if (!collab.live) {
    return (
      <div className="flex flex-col gap-2 p-3 text-[11px] leading-snug text-[var(--text-dim)]">
        <p>{me ? tr("collab.panel.openASharedProject") : tr("collab.panel.signInToCollaborate")}</p>
        <div>
          <Button onClick={me ? onProjects : onSignIn}>{me ? tr("collab.header.sharedProjects") : tr("collab.header.signIn")}</Button>
        </div>
      </div>
    );
  }

  const open = threads.filter((t) => !t.resolvedAt);
  const shown = (show === "open" ? open : threads.filter((t) => t.resolvedAt)).slice().sort((a, b) => (b.messages.at(-1)?.createdAt ?? 0) - (a.messages.at(-1)?.createdAt ?? 0));
  const tabButton = (id: PanelTab, label: ReactNode) => (
    <button
      key={id}
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`flex-1 rounded-[5px] px-1.5 py-1 text-[11px] font-medium ${tab === id ? "ui-seg-on" : "text-[var(--text-dim)] hover:bg-[var(--surface-3)]"}`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-2 p-2.5" data-testid="collab-panel">
      <div role="tablist" aria-label={tr("collab.panel.collaboration")} className="flex gap-0.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-0.5">
        {tabButton("people", tr("collab.panel.peopleCount", { count: peopleOf(peers, me?.id).length + 1 }))}
        {tabButton("activity", tr("collab.panel.activity"))}
        {tabButton("comments", tr("collab.panel.commentsCount", { count: open.length }))}
      </div>

      {tab === "people" && (
        <ul aria-label={tr("collab.panel.peopleHere")} className="flex flex-col gap-1">
          {me && (
            <li className="flex items-center gap-2 px-1 py-0.5 text-[11px]">
              <Avatar user={me} />
              <span className="min-w-0 flex-1 truncate text-[var(--text)]">
                {me.name} <span className="text-[var(--text-faint)]">{tr("collab.share.you")}</span>
              </span>
              <span className="text-[var(--text-faint)]">{roleLabel(collab.role ?? "viewer")}</span>
            </li>
          )}
          {peopleOf(peers, me?.id).map((p) => (
            <li key={p.user.id}>
              <button type="button" onClick={() => onGoToPeer(p)} className="flex w-full items-center gap-2 rounded-[5px] px-1 py-0.5 text-left text-[11px] hover:bg-[var(--surface-3)]">
                <Avatar user={p.user} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[var(--text)]">{p.user.name}</span>
                  <span className="block truncate text-[10.5px] text-[var(--text-faint)]">
                    {p.presence.designId ? tr("collab.panel.onDesign", { design: designName(p.presence.designId) }) : tr("collab.panel.justArrived")}
                  </span>
                </span>
                <span className="text-[var(--text-faint)]">{roleLabel(p.role)}</span>
              </button>
            </li>
          ))}
          {peopleOf(peers, me?.id).length === 0 && <li className="px-1 text-[11px] text-[var(--text-faint)]">{tr("collab.panel.nobodyElseIsHere")}</li>}
        </ul>
      )}

      {tab === "activity" &&
        (activity.length === 0 ? (
          <p className="px-1 text-[11px] text-[var(--text-faint)]">{tr("collab.panel.noActivityYet")}</p>
        ) : (
          <ul aria-label={tr("collab.panel.activity")} className="flex max-h-[22rem] flex-col gap-0.5 overflow-y-auto">
            {activity.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => onGoTo(a.designId, a.elementIds)} className="flex w-full items-start gap-2 rounded-[5px] px-1 py-1 text-left text-[11px] hover:bg-[var(--surface-3)]">
                  <Avatar user={a.user} size={18} />
                  <span className="min-w-0 flex-1 leading-snug text-[var(--text-dim)]">
                    <strong className="font-semibold text-[var(--text)]">{a.user.name}</strong> {activityText(a)}
                  </span>
                  <span className="shrink-0 text-[10px] text-[var(--text-faint)]">{ago(a.at)}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}

      {tab === "comments" && (
        <>
          <div className="flex items-center gap-1 text-[11px]">
            {(["open", "resolved"] as const).map((s) => (
              <button key={s} type="button" aria-pressed={show === s} onClick={() => setShow(s)} className={`rounded-[4px] px-1.5 py-0.5 ${show === s ? "bg-[var(--surface-3)] text-[var(--text)]" : "text-[var(--text-faint)]"}`}>
                {s === "open" ? tr("collab.panel.open") : tr("collab.panel.resolved")}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="px-1 text-[11px] leading-snug text-[var(--text-faint)]">{show === "open" ? tr("collab.panel.noOpenComments") : tr("collab.panel.noResolvedComments")}</p>
          ) : (
            <ul aria-label={tr("collab.panel.comments")} className="flex max-h-[22rem] flex-col gap-1 overflow-y-auto">
              {shown.map((t) => {
                const first = t.messages[0];
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => onOpenThread(t)} className="flex w-full items-start gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-left hover:border-[var(--border-strong)]">
                      <Avatar user={first.author} size={18} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10.5px] text-[var(--text-faint)]">
                          {first.author.name} · {designName(t.anchor.designId)} · {ago(t.messages.at(-1)?.createdAt ?? first.createdAt)}
                        </span>
                        <span className="line-clamp-2 block text-[11px] leading-snug text-[var(--text)]">{first.body}</span>
                        {t.messages.length > 1 && <span className="block text-[10.5px] text-[var(--text-faint)]">{tr("collab.panel.countReplies", { count: t.messages.length - 1 })}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="px-1 text-[10.5px] leading-snug text-[var(--text-faint)]">{tr("collab.panel.commentToolHint")}</p>
        </>
      )}
    </div>
  );
};
