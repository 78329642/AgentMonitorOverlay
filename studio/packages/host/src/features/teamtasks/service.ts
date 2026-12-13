import { Feature } from "../../core/feature.js";
import { TeamBoardHost } from "./board.js";
import { PlaneBotJobs } from "./plane-bot-jobs.js";
import { PlaneBotAutoIntake } from "./plane-bot-auto-intake.js";
import { PlaneBotFeedback } from "./plane-bot-feedback.js";
import { PlaneBotQuestions } from "./plane-bot-questions.js";
import { TeamBoardPoller } from "./team-board-poller.js";

export class TeamTasksFeature extends Feature<"tasks" | "bots" | "orchestration" | "sessions" | "botLeads" | "topics" | "topicDocs" | "gorilla" | "attachments"> {
  get gorilla() { return this.f.gorilla.board; }
  readonly board = new TeamBoardHost(this.host, this.gorilla);
  readonly planeFeedback = new PlaneBotFeedback(this.host, this.board);
  readonly planeBots = new PlaneBotJobs(this.host, this.board, this.planeFeedback);
  readonly poller = new TeamBoardPoller(() => this.store.db.isOpen && this.host.teamTasksEnabled(), (message) => this.host.log(message));
  readonly planeQuestions = new PlaneBotQuestions(this.host, this.board, this.poller);
  readonly planeAutoIntake = new PlaneBotAutoIntake(this.host, this.gorilla, this.planeBots, this.poller);
}
