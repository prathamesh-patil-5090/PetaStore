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
  codeLength: number;
};

function readCodeLength(type: unknown) {
  if (type && typeof type === "object" && "length" in type) {
    const length = Number((type as { length: unknown }).length);
    if (Number.isInteger(length) && length >= 5 && length <= 8) {
      return length;
    }
  }
  return 6;
}

async function sendLoginCode(
  client: GramJsClient,
  credentials: TelegramCredentials,
) {
  const { Api } = await loadGramJs();

  const invokeSendCode = async () => {
    const sendResult = await client.invoke(
      new Api.auth.SendCode({
        phoneNumber: credentials.phone,
        apiId: credentials.apiId,
        apiHash: credentials.apiHash,
        settings: new Api.CodeSettings({}),
      }),
    );

    if (sendResult instanceof Api.auth.SentCodeSuccess) {
      throw new Error("Already signed in after sending the login code.");
    }

    return sendResult;
  };

  try {
    const sendResult = await invokeSendCode();
    return {
      phoneCodeHash: sendResult.phoneCodeHash,
      isCodeViaApp: sendResult.type instanceof Api.auth.SentCodeTypeApp,
      codeLength: readCodeLength(sendResult.type),
    };
  } catch (error) {
    const message =
      error && typeof error === "object" && "errorMessage" in error
        ? String((error as { errorMessage: unknown }).errorMessage)
        : "";
    if (message === "AUTH_RESTART") {
      const sendResult = await invokeSendCode();
      return {
        phoneCodeHash: sendResult.phoneCodeHash,
        isCodeViaApp: sendResult.type instanceof Api.auth.SentCodeTypeApp,
        codeLength: readCodeLength(sendResult.type),
      };
    }
    throw error;
  }
}

export async function beginTelegramLogin(
  credentials: TelegramCredentials,
): Promise<LoginChallenge> {
  const client = await createTelegramClient(credentials);
  const { phoneCodeHash, isCodeViaApp, codeLength } = await sendLoginCode(
    client,
    credentials,
  );

  return {
    client,
    credentials,
    phoneCodeHash,
    isCodeViaApp,
    codeLength,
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
