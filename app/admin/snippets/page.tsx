import { requireAdminPage } from '@/lib/admin'
import SnippetsClient from './SnippetsClient'

export const metadata = { title: 'Email snippets - radcliffe.run Admin' }

export default async function SnippetsPage() {
  await requireAdminPage()
  return <SnippetsClient />
}
