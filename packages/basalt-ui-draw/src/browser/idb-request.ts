export function request<T>(source: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    source.addEventListener('success', () => resolve(source.result))
    source.addEventListener('error', () => reject(source.error))
  })
}
