import { loadGramJs, type GramJsClient } from "@/lib/telegram/gramjs";
import {
  createTelegramClient,
  persistEncryptedSession,
  type TelegramCredentials,
} from "@/lib/telegram/client";
import {
  getTelegramErrorMessage,
  isSessionPasswordNeeded,
} from "@/lib/telegram/errors";

export type LoginChallenge = {
  client: GramJsClient;
  credentials: TelegramCredentials;
  phoneCodeHash: string;
  isCodeViaApp: boolean;
};

export async function beginTelegramLogin(
  credentials: TelegramCredentials,
): Promise<LoginChallenge> {
  const client = await createTelegramClient(credentials);
  const { phoneCodeHash, isCodeViaApp } = await client.sendCode(
    { apiId: credentials.apiId, apiHash: credentials.apiHash },
    credentials.phone,
  );

  return {
    client,
    credentials,
    phoneCodeHash,
    isCodeViaApp,
  };
}

export async function submitTelegramCode(
  challenge: LoginChallenge,
  phoneCode: string,
): Promise<"authorized" | "password-required"> {
  const { Api } = await loadGramJs();

  try {
    await challenge.client.invoke(
      new Api.auth.SignIn({
        phoneNumber: challenge.credentials.phone,
        phoneCodeHash: challenge.phoneCodeHash,
        phoneCode,
      }),
    );
  } catch (error) {
    if (isSessionPasswordNeeded(error)) {
      return "password-required";
    }
    throw new Error(getTelegramErrorMessage(error));
  }

  await persistEncryptedSession(challenge.credentials, challenge.client);
  return "authorized";
}

export async function submitTelegramPassword(
  challenge: LoginChallenge,
  passwordValue: string,
) {
  try {
    await challenge.client.signInWithPassword(
      {
        apiId: challenge.credentials.apiId,
        apiHash: challenge.credentials.apiHash,
      },
      {
        password: async () => passwordValue,
        onError: async (error) => {
          throw error;
        },
      },
    );
  } catch (error) {
    throw new Error(getTelegramErrorMessage(error));
  }

  await persistEncryptedSession(challenge.credentials, challenge.client);
}
