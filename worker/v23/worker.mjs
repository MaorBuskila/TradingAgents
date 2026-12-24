// Optional private Cron entry point. No HTTP handler or schedule is installed here.
// The runtime awaits the handler promise. D1 owns cooldowns and bounded retries.
import { runTick } from './schedule.mjs'

export default {
  async scheduled(controller, env, _ctx) {
    let report
    try {
      controller?.noRetry?.()
      // Never pass scheduledTime, event data, or caller options as the clock.
      report = await runTick(env ?? {})
    } catch {
      throw new Error('v23 scheduled invocation failed')
    }
    if (report.status === 'missing_private_database' ||
        report.jobs.some(job => job.status === 'storage_error')) {
      // A rejected promise records failure without exporting provider or DB errors.
      throw new Error('v23 private storage failure')
    }
    return {
      status: report.status,
      jobs: report.jobs.map(({day,phase,status}) => ({day,phase,status})),
      trading_approved: false,
    }
  },
}
