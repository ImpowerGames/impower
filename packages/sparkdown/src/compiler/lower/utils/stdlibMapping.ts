import {
  lookupStdLibBuiltin,
} from "../../../runtime/StdLibSignatures";

export function mapStdLibCallToBuiltin(
  receiverName: string,
  methodName: string,
  argCount: number,
): string | null {
  return lookupStdLibBuiltin(receiverName, methodName, argCount);
}
