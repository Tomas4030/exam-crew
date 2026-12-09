import type { TokenUsage } from './types';
import { getUsdToEurRate } from './exchangeRate';

/** Add a reproducible EUR conversion only when OpenRouter supplied a complete USD total. */
export async function addEuroCost(
  usage: TokenUsage | undefined,
  previous?: TokenUsage,
): Promise<TokenUsage | undefined> {
  if (!usage) return undefined;

  const withoutConversion: TokenUsage = {
    ...usage,
    costEur: undefined,
    usdToEurRate: undefined,
    exchangeRateDate: undefined,
    exchangeRateSource: undefined,
  };

  if (usage.costComplete !== true || typeof usage.costUsd !== 'number') {
    return withoutConversion;
  }

  if (usage.costUsd === 0) {
    return { ...withoutConversion, costEur: 0 };
  }

  const rate = await getUsdToEurRate();
  if (!rate) {
    // Keep an existing conversion only when its USD total is unchanged.
    if (
      previous?.costComplete === true &&
      previous.costUsd === usage.costUsd &&
      typeof previous.costEur === 'number'
    ) {
      return {
        ...withoutConversion,
        costEur: previous.costEur,
        usdToEurRate: previous.usdToEurRate,
        exchangeRateDate: previous.exchangeRateDate,
        exchangeRateSource: previous.exchangeRateSource,
      };
    }
    return withoutConversion;
  }

  return {
    ...withoutConversion,
    costEur: Number((usage.costUsd * rate.rate).toFixed(10)),
    usdToEurRate: rate.rate,
    exchangeRateDate: rate.date,
    exchangeRateSource: rate.source,
  };
}
