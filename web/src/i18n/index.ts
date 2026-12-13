// Every UI string, by namespace. English is the shape; each `id` matches it key for key.
import accounts from './accounts.ts'
import common from './common.ts'
import commission from './commission.ts'
import dashboard from './dashboard.ts'
import errors from './errors.ts'
import events from './events.ts'
import files from './files.ts'
import jobDetail from './jobDetail.ts'
import jobs from './jobs.ts'
import matchPicks from './matchPicks.ts'
import members from './members.ts'
import newJob from './newJob.ts'
import products from './products.ts'
import research from './research.ts'
import settings from './settings.ts'
import shell from './shell.ts'
import stages from './stages.ts'
import steps from './steps.ts'
import takes from './takes.ts'
import tasks from './tasks.ts'
import templates from './templates.ts'
import timeline from './timeline.ts'
import upload from './upload.ts'

const NS = { accounts, commission, common, dashboard, errors, events, files, jobDetail, jobs, matchPicks, members, newJob, products, research, settings, shell, stages, steps, takes, tasks, templates, timeline, upload }

type Ns = typeof NS
export type Messages = { [K in keyof Ns]: Ns[K]['en'] }

const pick = (lang: 'en' | 'id') => Object.fromEntries(Object.entries(NS).map(([k, v]) => [k, v[lang]])) as Messages

export const messages: Record<'en' | 'id', Messages> = { en: pick('en'), id: pick('id') }
