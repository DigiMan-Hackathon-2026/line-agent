locals {
  image_digests = {
    production = {
      clinic   = "sha256:ad708ea73e375da67fb953f82b7fcab113c373a69c0f18efa618ab90ccf47bcb"
      drug     = "sha256:1af4c7b29c2894a19b53c4823bfdbc9fb510a1a73e9e2db8b1424652fd6e67bc"
      line     = "sha256:dd826b6792cb6238e1ceef0641c7a0ceee9c82575efbd01f5787d7fd2bb6de5c"
      matching = "sha256:3d81fdbaeb5024183edf196f0802a3d3bea55f95274d72dbd69bd23b2505fa45"
      voice    = "sha256:47f61b16a625b996a9c03193299e68ccf072461c59d6d5327411710f1e104615"
    }
    pilot = {
      clinic   = "sha256:ad708ea73e375da67fb953f82b7fcab113c373a69c0f18efa618ab90ccf47bcb"
      drug     = "sha256:1af4c7b29c2894a19b53c4823bfdbc9fb510a1a73e9e2db8b1424652fd6e67bc"
      line     = "sha256:cc96044b1f0b7c4abea50c106b384eca20eea6f83a5dad5d63dcea1ac717b42b"
      matching = "sha256:3d81fdbaeb5024183edf196f0802a3d3bea55f95274d72dbd69bd23b2505fa45"
    }
  }
  task_images = {
    for env, digests in local.image_digests : env => {
      for name, digest in digests : name => "${aws_ecr_repository.images[name].repository_url}@${digest}"
    }
  }
}
