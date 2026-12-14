import { useState } from "react";
import type { GorillaChatStatus, GorillaRobotStatus, ModelProfile, Session, Workspace } from "@amo-studio/protocol";
import { IconAgent, IconPlan } from "../../chat/icons.js";
import type { HostLink } from "../../host/client.js";
import { BoardSettings } from "./BoardSettings.js";
import { IntakeSettings } from "./IntakeSettings.js";
import { ChatSettings, chatStateLabel } from "./ChatSettings.js";
import type { GorillaSettingsTarget } from "./navigation.js";
import "./platform-settings.css";

export function GorillaPlatformSettings({ link, teamTasksEnabled, target, onConnected, profiles, workspaces, currentSession }: {
  link: HostLink;
  teamTasksEnabled?: boolean;
  target?: GorillaSettingsTarget;
  onConnected?: GorillaSettingsTarget["onConnected"];
  profiles: readonly ModelProfile[];
  workspaces: readonly Workspace[];
  currentSession?: Session;
}) {
  const [section, setSection] = useState(target?.section ?? "board");
  const [boardPage, setBoardPage] = useState<NonNullable<GorillaSettingsTarget["boardPage"]>>(target?.pendingCard ? "connection" : target?.boardPage ?? "connection");
  const [board, setBoard] = useState<GorillaRobotStatus>();
  const [chat, setChat] = useState<GorillaChatStatus>();

  return <div className="gorilla-platform" data-testid="gorilla-platform-settings">
    <h3 className="gorilla-platform-title">猩球办公</h3>
    <div className="gorilla-platform-split" data-section={section}>
      <nav className="gorilla-platform-nav" aria-label="猩球办公平台功能">
        <button type="button" aria-pressed={section === "board"} onClick={() => setSection("board")}>
          <IconPlan /><span><strong>团队任务</strong><small>{board?.robot?.name ?? (board?.error ? "连接异常" : board ? "未连接" : "检查中")}</small></span>
        </button>
        <button type="button" aria-pressed={section === "chat"} onClick={() => setSection("chat")}>
          <IconAgent /><span><strong>机器人聊天</strong><small>{chat ? chatStateLabel[chat.state] : "检查中"}</small></span>
        </button>
      </nav>
      <div className="gorilla-platform-detail">
        <div hidden={section !== "board"} role="region" aria-label="团队任务设置">
          <nav className="gorilla-chat-tabs gorilla-board-tabs" aria-label="团队任务功能">
            <button type="button" aria-pressed={boardPage === "connection"} onClick={() => setBoardPage("connection")}>看板与连接</button>
            <button type="button" aria-pressed={boardPage === "rules"} onClick={() => setBoardPage("rules")}>自动接单规则</button>
            <button type="button" aria-pressed={boardPage === "dispatch"} onClick={() => setBoardPage("dispatch")}>智能分配</button>
          </nav>
          <div hidden={boardPage !== "connection"}>
            <BoardSettings link={link} enabled={teamTasksEnabled} pendingCard={target?.pendingCard} onConnected={onConnected} onStatus={setBoard} />
          </div>
          <div hidden={boardPage === "connection"}>
            <IntakeSettings active={section === "board" && boardPage !== "connection"} smart={boardPage === "dispatch"} link={link} board={board}
              teamTasksEnabled={teamTasksEnabled} initialBotId={target?.section === "board" ? target.botId : undefined} workspaces={workspaces} />
          </div>
        </div>
        <div hidden={section !== "chat"}>
          <ChatSettings link={link} initialBotId={target?.section === "chat" ? target.botId : undefined} profiles={profiles} workspaces={workspaces} currentSession={currentSession} onStatus={setChat} />
        </div>
      </div>
    </div>
  </div>;
}
