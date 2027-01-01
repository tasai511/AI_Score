import { useLayoutEffect, useRef, useState } from "react";
import { themes, teamColors, capPreview } from "./appearance";
import type { ComponentType } from "react";
import type { HitType, ScoreCellMark, TeamKey } from "./types";
import { markExamples } from "./scoreLegendData";
import { markGroups } from "./notation";
import { defaultPreferences, usePreferences } from "./preferences";
import "./settings.css";

function SettingsIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M3 6h3m5 0h10M3 12h10m5 0h3M3 18h5m5 0h8"/>
    <circle cx="8.5" cy="6" r="2.5"/><circle cx="15.5" cy="12" r="2.5"/><circle cx="10.5" cy="18" r="2.5"/>
  </svg>;
}

type Artwork = {Symbol:ComponentType<{mark:ScoreCellMark;hitType?:HitType}>};
const hitExamples:Record<string,HitType> = {single:"single",double:"two-base",triple:"three-base",homer:"home-run"};

export function SettingsButton({Symbol}:Artwork) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="settings-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <SettingsIcon/>設定
    </button>
    {open && <SettingsDialog Symbol={Symbol} onClose={() => setOpen(false)}/>}
  </>;
}

type Preferences = ReturnType<typeof usePreferences>["settings"];

export function TeamColorDialog({ side, onClose }: { side: TeamKey; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { settings, save } = usePreferences();
  const [color, setColor] = useState(settings[side]);
  const [failed, setFailed] = useState(false);
  const other = side === "own" ? "opponent" : "own";
  const swap = settings[other] === color;
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLInputElement>(":checked")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  function confirm() {
    if (save({ ...settings, [side]: color, [other]: swap ? settings[side] : settings[other] })) onClose();
    else setFailed(true);
  }

  return <dialog className="settings-dialog team-color-dialog" ref={dialog} aria-labelledby="color-heading" onCancel={onClose}>
    <header><h2 id="color-heading">{side === "own" ? "自チーム" : "相手チーム"}の帽子の色</h2></header>
    <div className="settings-body">
      <div className="team-color-options">
        {teamColors.map(team => (
          <label key={team.id}>
            <input type="radio" name="team-color" value={team.id} checked={team.id === color}
              onChange={() => setColor(team.id)} />
            <span><span className="cap-preview" aria-hidden="true" style={{ backgroundImage: capPreview(team) }} />{team.name}</span>
          </label>
        ))}
      </div>
      <p aria-live="polite">{swap ? "もう一方のチームと色が入れ替わります。" : "帽子とユニフォームの色はサンプル以外の全試合に反映されます。"}</p>
    </div>
    {failed && <p role="alert">帽子の色を保存できませんでした。</p>}
    <footer>
      <button type="button" onClick={onClose}>キャンセル</button>
      <button type="button" onClick={confirm}>保存</button>
    </footer>
  </dialog>;
}

function ThemeSettings({ settings, change }: { settings: Preferences; change: (next: Preferences) => void }) {
  return (
    <fieldset>
      <legend>画面のテーマ</legend>
      <div className="settings-themes">
        {themes.map(theme => (
          <label key={theme.id}>
            <input type="radio" name="theme" value={theme.id} checked={theme.id === settings.theme}
              onChange={() => change({ ...settings, theme: theme.id })}/>
            <span>
              <span className="settings-sample" aria-hidden="true">
                <i style={{ background: theme.color }}/><i style={{ background: theme.accent }}/><i style={{ background: theme.tint }}/>
              </span>
              {theme.name}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SettingsDialog({ onClose, Symbol }: Artwork & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { settings, preview, save } = usePreferences();
  const [original] = useState(settings);
  const [page, setPage] = useState("テーマ");
  const {looking,swinging,foul,ball} = settings.marks;
  const duplicatePitch = new Set([looking,swinging,foul,ball]).size !== 4;
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  function change(next: Preferences) {
    setFailed(false);
    preview(next);
  }
  function cancel() {
    preview(original);
    onClose();
  }
  function confirm() {
    if (save(settings)) onClose();
    else setFailed(true);
  }

  return <dialog className="settings-dialog" ref={dialog} aria-labelledby="settings-heading" onCancel={cancel}>
    <header>
      <h2 id="settings-heading"><SettingsIcon/>設定</h2>
      <button type="button" className="settings-reset" onClick={() => change({ ...settings, theme: defaultPreferences.theme, marks: defaultPreferences.marks })}>テーマと記号を初期化</button>
    </header>
    <div className="settings-pages" role="group" aria-label="設定の種類">
      {["テーマ", "スコア記号"].map(name => (
        <button type="button" key={name} aria-pressed={page === name} onClick={() => setPage(name)}>{name}</button>
      ))}
    </div>
    <div className="settings-body" key={page}>
      {page === "テーマ" ? <ThemeSettings settings={settings} change={change}/> : <>
        <p>記号を選ぶと、左の見本が変わります。過去の試合にも反映され、記録や集計は変わりません。</p>
        {markGroups.map(group => (
          <fieldset key={group.name}>
            <legend>{group.name}</legend>
            {group.items.map(item => (
              <label key={item.id} className="settings-mark">
                {item.label}
                <span className="settings-glyph" aria-hidden="true">
                  {markExamples[item.id] ? <Symbol mark={markExamples[item.id]!} hitType={hitExamples[item.id]}/> :
                    item.id === "timing" ? settings.marks.timing.split(" ")[1] : settings.marks[item.id]}
                </span>
                <select aria-label={item.label} value={settings.marks[item.id]} onChange={event =>
                  change({ ...settings, marks: { ...settings.marks, [item.id]: event.currentTarget.value } })}>
                  {item.options.map(option => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
            ))}
            {group.name === "投球" && duplicatePitch && <p role="status">同じ記号の投球があります。スコア上では見分けられません。</p>}
          </fieldset>
        ))}
      </>}
    </div>
    {failed && <p role="alert">設定を保存できませんでした。端末の空き容量やブラウザの設定を確認してください。</p>}
    <footer>
      <button type="button" onClick={cancel}>キャンセル</button>
      <button type="button" onClick={confirm}>保存</button>
    </footer>
  </dialog>;
}
