import { useId } from "react";
import { projectWorkspaces, topicWorkspaceIds, type Task, type Topic, type Workspace } from "@amo-studio/protocol";
import { IconChevronDown, IconFolder } from "../chat/icons.js";
import { TopBarName } from "./TopBarName.js";
import { topicSurface } from "../board/botMaterials.js";

export function TopicProjects({ topic, tasks, workspaces }: {
  topic: Topic;
  tasks: readonly Task[];
  workspaces: readonly Workspace[];
}) {
  const id = useId();
  const activeProjects = projectWorkspaces(workspaces);
  const byId = new Map(activeProjects.map((project) => [project.id, project]));
  const projects = topicWorkspaceIds(topic, tasks, activeProjects).map((projectId) => byId.get(projectId)!);
  return <>
    <button type="button" className="tb-topic" {...topicSurface(topic, tasks)} popoverTarget={id} aria-label={topic.title + "，查看关联项目"}>
      <TopBarName key={topic.title} className="brand-scope" name={topic.title} /><IconChevronDown />
    </button>
    <div id={id} className="topic-projects-popover" popover="auto" role="region" aria-label="专题关联项目">
      <div className="tb-topic-title">{topic.title}</div>
      <h2>{projects.length ? `关联项目 · ${projects.length}` : "暂无关联项目"}</h2>
      {projects.length > 0 && <ul>
        {projects.map((project) => <li key={project.id}><IconFolder /><span>{project.name}</span></li>)}
      </ul>}
    </div>
  </>;
}
