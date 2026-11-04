"""Bundle this project's acyclic, named-only ESM modules without third-party dependencies.

This is intentionally a restricted assembler, not a general JavaScript bundler.
Only whole-line static named imports/re-exports and named declarations are accepted.
Bindings are immutable exports in this module graph. Unsupported syntax/cycles fail
at build time. Production parity is checked by the standalone Worker test suite.
"""
import re
from pathlib import Path

def bundle_named(entry: Path, prefix='__aqsa_module_'):
    modules, emitted, active = {}, [], set()
    declaration = re.compile(r'^export ((?:async )?function|class|const|let|var)\s+(\w+)', re.M)
    linkage = re.compile(r"^(import|export)\s*\{([^}]+)\}\s*from\s*['\"]([^'\"]+)['\"];?\s*$", re.M)

    def visit(path):
        path = path.resolve()
        if path in active:
            raise ValueError('cyclic module graph: ' + str(path))
        if path in modules:
            return modules[path]
        active.add(path)
        source = path.read_text(encoding='utf-8')
        exports, prelude = {}, []
        def link(match):
            kind, names, relative = match.groups()
            if not relative.startswith('.'):
                raise ValueError('external import not supported: ' + relative)
            dependency = visit(path.parent / relative)
            bindings = []
            for item in names.split(','):
                if not item.strip(): continue
                pair = re.split(r'\s+as\s+', item.strip())
                original, local = pair[0], pair[-1]
                assert re.fullmatch(r'\w+', original) and re.fullmatch(r'\w+', local)
                bindings.append(original + ':' + local)
                if kind == 'export': exports[local] = local
            prelude.append('const {' + ','.join(bindings) + '} = ' + dependency + ';')
            return ''
        source = linkage.sub(link, source)
        def unexport(match):
            kind, name = match.groups()
            exports[name] = name
            return kind + ' ' + name
        source = declaration.sub(unexport, source)
        if re.search(r'^\s*(?:import|export)\s', source, re.M):
            raise ValueError('unsupported module syntax in ' + str(path))
        name = prefix + str(len(modules))
        modules[path] = name
        emitted.append('const '+name+' = (()=>{\n'+'\n'.join(prelude)+'\n'+source+'\nreturn {'+','.join(exports)+'};\n})();')
        active.remove(path)
        return name
    root = visit(entry)
    return '\n'.join(emitted), root
