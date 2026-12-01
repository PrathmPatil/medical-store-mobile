import * as ExpoCrypto from 'expo-crypto';

type RandomCrypto = {
  getRandomValues: <T extends ArrayBufferView>(typedArray: T) => T;
};

const scope = globalThis as typeof globalThis & { crypto?: RandomCrypto };

if (typeof scope.crypto?.getRandomValues !== 'function') {
  const current = scope.crypto ?? ({} as RandomCrypto);
  scope.crypto = {
    ...current,
    getRandomValues(typedArray) {
      return ExpoCrypto.getRandomValues(typedArray as never) as typeof typedArray;
    },
  };
}
