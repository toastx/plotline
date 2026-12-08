import { expectTypeOf, test } from 'vitest';
import type { Aspect, ChartSpec, Variant } from '@plotline/types';

test('only heat, hairline and report remain', () => {
    expectTypeOf<Variant>().toEqualTypeOf<'heat' | 'hairline' | 'report'>();
    expectTypeOf<'paper' | 'candle' | 'split'>().not.toExtend<Variant>();
    expectTypeOf<ChartSpec['variant']>().toEqualTypeOf<Variant>();
});

test('aspect has the three ratios and aside is optional', () => {
    expectTypeOf<Aspect>().toEqualTypeOf<'16:9' | '4:3' | '1:1'>();
    expectTypeOf<ChartSpec['aspect']>().toEqualTypeOf<Aspect>();
    expectTypeOf<ChartSpec['aside']>().toEqualTypeOf<string | undefined>();
});
