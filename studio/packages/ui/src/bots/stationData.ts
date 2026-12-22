import type { BotRequest, StudioBot } from "@amo-studio/protocol";
import { call, type HostLink } from "../host/client.js";
import { useLiveResource } from "../host/live.js";

export function useStationRequests(link: HostLink, bot: StudioBot) {
  return useLiveResource<readonly BotRequest[]>({
    initial: [], reset: true,
    load: () => call(link, "GET /api/bot-requests").then(rows => rows.filter(row => row.botId === bot.id)),
    reloadOn: event => event.type === "bot-lead.changed" || event.type === "bots.changed" ||
      (event.type === "session.upserted" && !!bot.taskId && event.session.taskId === bot.taskId),
    reloadDelay: 150,
  }, [link.url, link.token, bot.id]);
}

export function useDeliverySummary(link: HostLink, id: string) {
  const [stats] = useLiveResource({
    initial: null, reset: true,
    load: async () => {
      const rows = await call(link, "GET /api/bots/delivery-stats");
      return (rows.find(row => row.botId === id)?.rows ?? []).reduce((sum, row) => ({
        accepted: sum.accepted + row.accepted, returned: sum.returned + row.returned,
      }), { accepted: 0, returned: 0 });
    },
    reloadOn: event => event.type === "bots.changed",
    reloadDelay: 150,
  }, [link.url, link.token, id]);
  const badge = !stats ? "—" : stats.accepted >= 100 ? "百次验收" : stats.accepted >= 10 ? "交付熟手" : stats.accepted ? "初次过关" : "新面孔";
  return { stats, badge };
}
