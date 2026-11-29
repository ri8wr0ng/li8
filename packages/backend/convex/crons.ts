import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Empty Trash of anything deleted more than TRASH_DAYS ago.
crons.cron("purge trash", "0 3 * * *", internal.trash.purgeExpired, {});

// Look up the newest chapter or episode out for series linked to AniList or TVmaze.
crons.cron("check releases", "0 6 * * *", internal.releases.checkAll, {});

export default crons;
