/** Clinic activity lists for the Reports screen. Money and stock reports live with their modules. */
import { Router } from 'express';
import { clinicToday } from '../lib/clinic-date.ts';
import { requireAuth, requirePermission } from '../middleware/auth.ts';
import { REGISTER_REPORTS, registerReport, type RegisterReportId } from '../services/register-reports.ts';

const router = Router();
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

router.get('/reports/register/:type', requireAuth, requirePermission('reports.view'), async (req, res) => {
  const type = String(req.params.type);
  const today = clinicToday();
  const { from = `${today.slice(0, 7)}-01`, to = today } = req.query;
  if (!Object.hasOwn(REGISTER_REPORTS, type)) {
    res.status(404).json({ error: 'There is no report with that name.' });
    return;
  }
  if (!isDate(from) || !isDate(to) || from > to) {
    res.status(400).json({ error: 'Choose a start date that is not after the end date.' });
    return;
  }
  res.json({ report: { ...(await registerReport(type as RegisterReportId, from, to)), from, to } });
});

export default router;
