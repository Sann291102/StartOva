import { Limits } from '@/components/discipline/Limits';

export const metadata = { title: "Today's limits — StartOva" };

/**
 * The person's own trading rules. They can be changed here, but a looser rule
 * starts on the next trading day: a limit you can raise at the moment it binds is
 * not a limit. Going past one costs a written reason on the order instead.
 */
export default function DisciplinePage() {
  return <Limits />;
}
