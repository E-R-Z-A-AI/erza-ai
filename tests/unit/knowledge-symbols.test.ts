import { describe, expect, it } from 'vitest';
import { hasSymbols, outlineOf, symbolWords } from '../../server/src/features/knowledge/search/symbols.ts';

const outline = (type: string, source: string, max = 100) => outlineOf(type, source.split('\n').map((text, i) => ({ text, location: `line ${i + 1}`, group: '' })), max);
const names = (type: string, source: string) => outline(type, source).symbols.map((s) => `${s.line}:${s.kind}:${s.name}`);

describe('symbol outlines', () => {
  it('reads TypeScript and JavaScript declarations and class methods, not control flow', () => {
    expect(names('ts', [
      'export interface Order { id: string }',
      'export type Id<T> = T | null;',
      'export const MAX = 3;',
      'export async function place(o: Order) {',
      '  if (o) {',
      '    return o;',
      '  }',
      '}',
      'export abstract class Book {',
      '  private async add(item: string): Promise<void> {',
      '    for (const x of []) {',
      '    }',
      '  }',
      '}',
      'enum Mode { A }',
    ].join('\n'))).toEqual(['1:interface:Order', '2:type:Id', '3:const:MAX', '4:function:place', '9:class:Book', '10:method:add', '15:enum:Mode']);
    expect(names('js', 'function* gen() {}\nconst inner = 1;\n  const nested = 2;')).toEqual(['1:function:gen', '2:const:inner']);
  });

  it('reads C# namespaces, types and methods with modifiers, not calls', () => {
    expect(names('cs', [
      'namespace Shop.Orders;',
      'public sealed record Order(int Id);',
      'public interface IBook { }',
      'internal static class Totals',
      '{',
      '    public static async Task<decimal> SumAsync(IEnumerable<Order> orders)',
      '    {',
      '        var x = Foo(1);',
      '        return await Task.FromResult(new Bar(2));',
      '    }',
      '    private readonly Foo _foo = new Foo();',
      '}',
      'public enum Kind { A }',
    ].join('\n'))).toEqual(['1:namespace:Shop.Orders', '2:record:Order', '3:interface:IBook', '4:class:Totals', '6:method:SumAsync', '13:enum:Kind']);
  });

  it('reads Python, PowerShell, Go, Rust, Java, Kotlin and Dart', () => {
    expect(names('py', 'class A:\n    async def run(self):\n        pass\ndef main(): pass')).toEqual(['1:class:A', '2:function:run', '4:function:main']);
    expect(names('ps1', 'function Get-Thing {\n}\nclass Box {}\n  Function Set-Thing {}')).toEqual(['1:function:Get-Thing', '3:class:Box', '4:function:Set-Thing']);
    expect(names('go', 'func Run() {}\nfunc (s *Server) Start() error {\n}\ntype Server struct {\n}\ntype ID string')).toEqual(['1:function:Run', '2:method:Start', '4:struct:Server', '6:type:ID']);
    expect(names('rs', 'pub struct Order;\nimpl Order {\n    pub async fn place(&self) {}\n}\nimpl Display for Order {}\npub(crate) trait T {}')).toEqual(['1:struct:Order', '2:impl:Order', '3:function:place', '5:impl:Order', '6:trait:T']);
    expect(names('java', 'public class Shop {\n  public static void main(String[] args) {\n    if (x) {}\n  }\n}\ninterface Pay {}')).toEqual(['1:class:Shop', '2:method:main', '6:interface:Pay']);
    expect(names('kt', 'data class User(val id: Int)\nobject Db\nprivate suspend fun <T> load(x: T): T = x\nfun String.shout() = this')).toEqual(['1:class:User', '2:object:Db', '3:function:load', '4:function:shout']);
    expect(names('dart', 'abstract class Widget {}\nmixin Logs {}\nenum Color { red }')).toEqual(['1:class:Widget', '2:mixin:Logs', '3:enum:Color']);
  });

  it('caps the symbols, counts lines, and knows its languages', () => {
    expect(outline('py', 'def a(): pass\ndef b(): pass\ndef c(): pass', 2)).toMatchObject({ lines: 3, symbols: [{ name: 'a' }, { name: 'b' }] });
    expect(outline('md', '# Title\ntext')).toEqual({ symbols: [], lines: 2 });
    expect(hasSymbols('cs') && hasSymbols('ps1') && !hasSymbols('md')).toBe(true);
  });

  it('reads a name as words', () => {
    expect(symbolWords('getUserById')).toBe('get User By Id');
    expect(symbolWords('ORDERS_PORT')).toBe('ORDERS PORT');
    expect(symbolWords('HTTPServer')).toBe('HTTP Server');
  });
});
