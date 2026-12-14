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
    <div className="gorilla-platform-head">
      <h3 className="gorilla-platform-title">猩球办公</h3>
      <nav className="gorilla-platform-nav" aria-label="猩球办公平台功能">
        <button type="button" aria-pressed={section === "board"} onClick={() => setSection("board")}>
          <IconPlan /><span><strong>团队任务</strong><small>{board?.robot?.name ?? (board?.error ? "连接异常" : board ? "未连接" : "检查中")}</small></span>
        </button>
        <button type="button" aria-pressed={section === "chat"} onClick={() => setSection("chat")}>
          <IconAgent /><span><strong>机器人聊天</strong><small>{chat ? chatStateLabel[chat.state] : "检查中"}</small></span>
        </button>
      </nav>
    </div>

    <div className="gorilla-platform-body">
      <div hidden={section !== "board"} role="region" aria-label="团队任务设置">
        <IntakeSettings
          active={section === "board"}
          attentionId={target?.section === "board" ? target.attentionId : undefined}
          page={boardPage}
          onPage={setBoardPage}
          link={link}
          board={board}
          teamTasksEnabled={teamTasksEnabled}
          workspaces={workspaces}
          connectionPanel={
            <BoardSettings link={link} enabled={teamTasksEnabled} pendingCard={target?.pendingCard} onConnected={onConnected} onStatus={setBoard} />
          }
        />
      </div>
      <div hidden={section !== "chat"}>
        <ChatSettings link={link} initialBotId={target?.section === "chat" ? target.botId : undefined} attentionId={target?.section === "chat" ? target.attentionId : undefined} profiles={profiles} workspaces={workspaces} currentSession={currentSession} onStatus={setChat} />
      </div>
    </div>
  </div>;
}
