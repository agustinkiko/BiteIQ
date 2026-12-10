import { createNativeStackNavigator, NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";

import { AuthLanding, RESET_LINK_FAILED, takeAuthLanding } from "@/auth/authLanding";
import { useSignInMethods } from "@/auth/signInMethods";
import { CheckEmailScreen } from "@/screens/CheckEmailScreen";
import { CreateAccountScreen } from "@/screens/CreateAccountScreen";
import { ForgotPasswordScreen } from "@/screens/ForgotPasswordScreen";
import { LoginScreen } from "@/screens/LoginScreen";
import { ResetPasswordScreen } from "@/screens/ResetPasswordScreen";
import { ServerScreen } from "@/screens/ServerScreen";
import { WelcomeScreen } from "@/screens/WelcomeScreen";
import { SignedOutStackParamList } from "@/types/navigation";

const Stack = createNativeStackNavigator<SignedOutStackParamList>();

type ScreenProps<Name extends keyof SignedOutStackParamList> = NativeStackScreenProps<SignedOutStackParamList, Name>;

/** Where a signed-out person starts: Welcome, or the step an email link or Google sent them back to. */
type Start =
  | { name: "Welcome" }
  | { name: "SignIn"; params: { message: string } }
  | { name: "ForgotPassword"; params: { message: string } }
  | { name: "ResetPassword"; params: { token: string } };

function initialRoute(landing: AuthLanding): Start {
  switch (landing.kind) {
    case "reset":
      return { name: "ResetPassword", params: { token: landing.token } };
    case "reset-failed":
      return { name: "ForgotPassword", params: { message: RESET_LINK_FAILED } };
    case "message":
      return { name: "SignIn", params: { message: landing.message } };
    case "none":
      return { name: "Welcome" };
  }
}

export function SignedOutNavigator() {
  const [start] = useState(() => initialRoute(takeAuthLanding()));

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }} initialRouteName={start.name}>
      <Stack.Screen name="Welcome" component={Welcome} />
      <Stack.Screen name="SignIn" component={SignIn} initialParams={start.name === "SignIn" ? start.params : undefined} />
      <Stack.Screen name="CreateAccount" component={CreateAccount} />
      <Stack.Screen name="CheckEmail" component={CheckEmail} />
      <Stack.Screen
        name="ForgotPassword"
        component={ForgotPassword}
        initialParams={start.name === "ForgotPassword" ? start.params : undefined}
      />
      <Stack.Screen
        name="ResetPassword"
        component={ResetPassword}
        initialParams={start.name === "ResetPassword" ? start.params : undefined}
      />
      <Stack.Screen name="ChooseServer" component={ChooseServer} />
    </Stack.Navigator>
  );
}

function Welcome({ navigation }: ScreenProps<"Welcome">) {
  const methods = useSignInMethods().data;
  return (
    <WelcomeScreen
      methods={methods}
      onCreateAccount={() => navigation.navigate("CreateAccount")}
      onSignIn={() => navigation.navigate("SignIn")}
    />
  );
}

function SignIn({ navigation, route }: ScreenProps<"SignIn">) {
  const methods = useSignInMethods().data;
  return (
    <LoginScreen
      methods={methods}
      initialMessage={route.params?.message}
      onForgotPassword={() => navigation.navigate("ForgotPassword")}
      onCreateAccount={() => navigation.navigate("CreateAccount")}
      onChangeServer={() => navigation.navigate("ChooseServer")}
      onConfirmEmail={(email) => navigation.navigate("CheckEmail", { email, resent: true })}
    />
  );
}

function CreateAccount({ navigation, route }: ScreenProps<"CreateAccount">) {
  const methods = useSignInMethods().data;
  return (
    <CreateAccountScreen
      methods={methods}
      initialEmail={route.params?.email}
      onBack={() => goBackOr(navigation, "Welcome")}
      onSignIn={() => navigation.navigate("SignIn")}
      onCheckEmail={(email) => navigation.navigate("CheckEmail", { email })}
    />
  );
}

function CheckEmail({ navigation, route }: ScreenProps<"CheckEmail">) {
  return (
    <CheckEmailScreen
      email={route.params.email}
      resent={route.params.resent}
      onBack={() => goBackOr(navigation, "Welcome")}
      onChangeAddress={() => navigation.navigate("CreateAccount", { email: route.params.email })}
    />
  );
}

function ForgotPassword({ navigation, route }: ScreenProps<"ForgotPassword">) {
  const methods = useSignInMethods().data;
  return (
    <ForgotPasswordScreen
      methods={methods}
      initialMessage={route.params?.message}
      onBack={() => goBackOr(navigation, "SignIn")}
    />
  );
}

function ResetPassword({ navigation, route }: ScreenProps<"ResetPassword">) {
  return (
    <ResetPasswordScreen
      token={route.params.token}
      onSignIn={() => navigation.reset({ index: 0, routes: [{ name: "SignIn" }] })}
      onRequestNewLink={() => navigation.reset({ index: 0, routes: [{ name: "ForgotPassword" }] })}
    />
  );
}

function ChooseServer({ navigation }: ScreenProps<"ChooseServer">) {
  return <ServerScreen onBack={() => goBackOr(navigation, "SignIn")} />;
}

/** A screen opened from an email link has nothing behind it to go back to. */
function goBackOr(
  navigation: ScreenProps<keyof SignedOutStackParamList>["navigation"],
  fallback: "Welcome" | "SignIn"
) {
  if (navigation.canGoBack()) navigation.goBack();
  else navigation.navigate(fallback);
}
