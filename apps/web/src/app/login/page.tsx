import { SignInScreen } from '@/components/public/SignInScreen';

export const metadata = { title: 'Sign in · StartOva', description: 'Sign in to your StartOva paper trading workspace.' };

export default function LoginPage() {
  return <SignInScreen mode="login" />;
}
