import { SignInScreen } from '@/components/public/SignInScreen';

export const metadata = { title: 'Create your account · StartOva', description: 'Create a free StartOva account. Everything runs on paper trading.' };

export default function SignupPage() {
  return <SignInScreen mode="signup" />;
}
