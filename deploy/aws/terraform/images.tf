locals {
  worker_drug_image_digest = "sha256:d9a8f7a4b3af2099d59fa5433eb4b22af43cdcb2784675859c505d4ed0895cd9"
  image_digests = {
    production = {
      clinic   = "sha256:ad708ea73e375da67fb953f82b7fcab113c373a69c0f18efa618ab90ccf47bcb"
      drug     = "sha256:1af4c7b29c2894a19b53c4823bfdbc9fb510a1a73e9e2db8b1424652fd6e67bc"
      line     = "sha256:4f3a73ee172a4f9976b013dd0c880741260c5e4b540471d15b713f3def51c1f0"
      matching = "sha256:3d81fdbaeb5024183edf196f0802a3d3bea55f95274d72dbd69bd23b2505fa45"
      voice    = "sha256:d1e10c742ea28ca99fa15533b608f17b036b2e2b7aedcc57d8fabf0a7e3bb856"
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
